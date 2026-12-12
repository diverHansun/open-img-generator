import { providerImageMaxBytes } from '../providers/model-spec-index';
import {
  db,
  listRemoteLocalizationCandidates,
  markRemoteImageExpired,
  promoteRemoteImageToManaged,
  type DbClient,
  type RemoteLocalizationCandidate,
} from '../db';
import { StorageError } from '../errors';
import { providerRemoteHostRules, providerRemoteTtlMs } from '../media-output/remote-url';
import { logSafeEvent } from '../observability/safe-logger';
import type { ProviderId } from '../providers/types';
import { downloadAndStore, removeStoredFile } from '../storage';

const CANDIDATE_SCAN_LIMIT = 100;
const DOWNLOADS_PER_RUN = 8;
const MIN_RETRY_MS = 5_000;
const MAX_RETRY_MS = 10 * 60_000;
/** A rejected signed URL (403/404) rarely recovers; stop after a few tries. */
const MAX_PERMANENT_FAILURES = 3;

type RetryState = { failures: number; nextAttemptAt: number };

type LocalizerState = {
  client: DbClient | null;
  running: Promise<void> | null;
  rerun: boolean;
  /** In-process backoff only: a restart retries every live reference once. */
  retries: Map<string, RetryState>;
};

export type LocalizeRemoteImagesResult = {
  attempted: number;
  localized: number;
  failed: number;
  expired: number;
};

// Next may load this module once per route bundle; the worker singleton and
// its localizer state must be shared through globalThis like the worker timer.
function localizerState(): LocalizerState {
  const globalState = globalThis as typeof globalThis & {
    __openImageGeneratorRemoteLocalizer?: LocalizerState;
  };
  globalState.__openImageGeneratorRemoteLocalizer ??= {
    client: null,
    running: null,
    rerun: false,
    retries: new Map(),
  };
  return globalState.__openImageGeneratorRemoteLocalizer;
}

function removeStoredFileQuietly(storagePath: string): void {
  try {
    removeStoredFile(storagePath);
  } catch {
    // Orphan cleanup handles a crash or failed compensation.
  }
}

/**
 * Rows stored before a model declared its URL lifetime have no expiry; derive
 * it from the creation time so dead links are retired instead of re-fetched.
 */
function isPastProviderTtl(candidate: RemoteLocalizationCandidate, now: number): boolean {
  if (candidate.remoteExpiresAt !== null) return false;
  const ttlMs = providerRemoteTtlMs(candidate.provider as ProviderId, candidate.model);
  return ttlMs !== undefined && Date.parse(candidate.createdAt) + ttlMs <= now;
}

function nextAttemptAt(failures: number, error: unknown, now: number): number {
  const permanent = error instanceof StorageError && !error.retryable &&
    error.diagnostic?.category === 'remote_http_rejected';
  if (permanent && failures >= MAX_PERMANENT_FAILURES) return Number.POSITIVE_INFINITY;
  return now + Math.min(MIN_RETRY_MS * 2 ** (failures - 1), MAX_RETRY_MS);
}

function failureCode(error: unknown): string {
  if (error instanceof StorageError && error.diagnostic) {
    return error.diagnostic.category.toUpperCase();
  }
  return 'STORAGE_ERROR';
}

/**
 * Copies provider-hosted results into managed storage before their signed URLs
 * expire, so history only loses an image through the app's own retention.
 */
export async function localizeRemoteImages(
  options: { db?: DbClient; now?: number } = {},
): Promise<LocalizeRemoteImagesResult> {
  const client = options.db ?? db;
  const now = options.now ?? Date.now();
  const { retries } = localizerState();
  const result: LocalizeRemoteImagesResult = {
    attempted: 0,
    localized: 0,
    failed: 0,
    expired: 0,
  };
  const due: RemoteLocalizationCandidate[] = [];
  const liveIds = new Set<string>();
  let after: RemoteLocalizationCandidate | undefined;
  // Page past failed/backing-off rows so they cannot hide newer results.
  // Keyset pagination also stays stable when legacy expired rows are removed.
  while (due.length < DOWNLOADS_PER_RUN) {
    const candidates = listRemoteLocalizationCandidates(
      new Date(now).toISOString(), CANDIDATE_SCAN_LIMIT, client, after,
    );
    for (const candidate of candidates) {
      if (isPastProviderTtl(candidate, now)) {
        if (markRemoteImageExpired(candidate.id, new Date(now).toISOString(), client)) {
          result.expired += 1;
        }
        retries.delete(candidate.id);
      } else {
        liveIds.add(candidate.id);
        if ((retries.get(candidate.id)?.nextAttemptAt ?? 0) <= now &&
            due.length < DOWNLOADS_PER_RUN) due.push(candidate);
      }
    }
    if (candidates.length < CANDIDATE_SCAN_LIMIT) {
      for (const id of retries.keys()) if (!liveIds.has(id)) retries.delete(id);
      break;
    }
    after = candidates[candidates.length - 1];
  }

  for (const candidate of due) {
    result.attempted += 1;
    try {
      const stored = await downloadAndStore(candidate.remoteUrl, {
        maxBytes: providerImageMaxBytes(candidate.provider as ProviderId, candidate.model),
        proxyMappedHostRules: providerRemoteHostRules(
          candidate.provider as ProviderId,
          candidate.model,
        ),
      });
      let promoted = false;
      try {
        promoted = promoteRemoteImageToManaged(candidate.id, stored, client);
      } finally {
        // A concurrent favorite or relay may have promoted the row first.
        if (!promoted) removeStoredFileQuietly(stored.storagePath);
      }
      retries.delete(candidate.id);
      if (promoted) {
        result.localized += 1;
        logSafeEvent({
          event: 'media.remote_localized',
          imageId: candidate.id,
          provider: candidate.provider,
        });
      }
    } catch (error) {
      result.failed += 1;
      const failures = (retries.get(candidate.id)?.failures ?? 0) + 1;
      retries.set(candidate.id, {
        failures,
        nextAttemptAt: nextAttemptAt(failures, error, options.now ?? Date.now()),
      });
      logSafeEvent({
        event: 'media.remote_localize_failed',
        imageId: candidate.id,
        provider: candidate.provider,
        code: failureCode(error),
        hostname: error instanceof StorageError ? error.diagnostic?.hostname : undefined,
      });
    }
  }
  return result;
}

/** Called by the worker singleton; requests are ignored until it starts. */
export function enableRemoteLocalization(client: DbClient): void {
  localizerState().client = client;
}

export function disableRemoteLocalization(): void {
  localizerState().client = null;
}

/**
 * Starts a background localization pass without blocking the caller. Requests
 * that arrive mid-pass coalesce into one follow-up pass.
 */
export function requestRemoteImageLocalization(): void {
  const state = localizerState();
  if (!state.client) return;
  if (state.running) {
    state.rerun = true;
    return;
  }
  state.running = (async () => {
    do {
      state.rerun = false;
      const client = state.client;
      if (!client) return;
      await localizeRemoteImages({ db: client });
    } while (state.rerun);
  })()
    .catch(() => {
      logSafeEvent({ event: 'worker.tick_failed', code: 'REMOTE_LOCALIZE_FAILED' });
    })
    .finally(() => {
      state.running = null;
    });
}
