import fs from 'node:fs';
import path from 'node:path';
import {
  countRetainedFavorites,
  listGenerationJobResultSnapshots,
  listKnownRemoteExpiryCandidates,
  listRetentionCandidates,
  listReferencedStoragePaths,
  listUnusedUploads,
  deleteUnusedUpload,
  listExpiredUploads,
  expireUpload,
  markImageExpiredIfUnfavorited,
  markRemoteImageExpired,
  type DbClient,
} from '../db';
import { db } from '../db';
import { getStorageRoot, removeStoredFile } from './index';
import { getImageRetentionPolicy } from '../app-settings';
import {
  acquireCleanupLock,
  isStorageInternalPath,
  storagePathHash,
  verifyStorageOwnership,
} from './ownership';
import { toPortableStoragePath } from './relative-path';
import { logSafeEvent } from '../observability/safe-logger';

export type CleanupOptions = {
  db?: DbClient;
  retentionDays?: number;
  orphanGraceMs?: number;
  dryRun?: boolean;
};

export type CleanupResult = {
  retainedFavorites: number;
  expiredImages: number;
  expiredUploads: number;
  deletedFiles: number;
  deletedOrphans: number;
  failures: number;
  skipped: boolean;
  skipReason?: 'ownership' | 'locked';
};

function walkFiles(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  const files: string[] = [];
  const visit = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) files.push(absolute);
    }
  };
  visit(root);
  return files;
}

function stagedIdsFromSnapshots(snapshots: string[]): Set<string> {
  const ids = new Set<string>();
  for (const snapshot of snapshots) {
    try {
      const parsed = JSON.parse(snapshot) as unknown;
      if (!Array.isArray(parsed)) continue;
      for (const value of parsed) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        const reference = (value as Record<string, unknown>).url;
        if (typeof reference !== 'string') continue;
        const match = /^staging:([0-9a-f-]{36})$/i.exec(reference);
        if (match) ids.add(match[1]!);
      }
    } catch {
      // Invalid snapshots are handled by lifecycle; cleanup never logs content.
    }
  }
  return ids;
}

export function cleanupStoredImages(options: CleanupOptions = {}): CleanupResult {
  const client = options.db ?? db;
  const retentionDays = options.retentionDays ?? getImageRetentionPolicy().days;
  const orphanGraceMs = options.orphanGraceMs ?? Number(process.env.IMAGE_ORPHAN_GRACE_MS ?? 3_600_000);
  const now = Date.now();
  const runId = crypto.randomUUID();
  const result: CleanupResult = {
    retainedFavorites: retentionDays > 0
      ? countRetainedFavorites(
          new Date(now - retentionDays * 86_400_000).toISOString(),
          client,
        )
      : 0,
    expiredImages: 0,
    expiredUploads: 0,
    deletedFiles: 0,
    deletedOrphans: 0,
    failures: 0,
    skipped: false,
  };
  const root = getStorageRoot();
  try {
    verifyStorageOwnership(root, client);
  } catch {
    result.skipped = true;
    result.skipReason = 'ownership';
    logSafeEvent({ event: 'storage.cleanup_skipped', runId, reason: 'ownership' });
    return result;
  }
  const lock = acquireCleanupLock(root);
  if (!lock) {
    result.skipped = true;
    result.skipReason = 'locked';
    logSafeEvent({ event: 'storage.cleanup_skipped', runId, reason: 'locked' });
    return result;
  }
  try {
    const referenced = new Set(listReferencedStoragePaths(client).map(toPortableStoragePath));
    logSafeEvent({ event: 'storage.cleanup_started', runId, referencedFiles: referenced.size });
    const unusedCutoff = new Date(now - 86_400_000).toISOString();
    const retentionCutoff = new Date(now - retentionDays * 86_400_000).toISOString();
    function removeExpiredFile(id: string, storagePath: string | null) {
      if (!storagePath || options.dryRun) return;
      try {
        removeStoredFile(storagePath);
        result.deletedFiles += 1;
        logSafeEvent({
          event: 'storage.file_removed', runId, mediaKind: 'image', entityId: id,
          reason: 'retention', pathHash: storagePathHash(storagePath),
        });
      } catch {
        if (!fs.existsSync(path.resolve(root, storagePath))) {
          result.deletedFiles += 1;
        } else {
          result.failures += 1;
          logSafeEvent({ event: 'storage.file_remove_failed', runId, entityId: id, code: 'REMOVE_FAILED' });
        }
      }
    }
    for (const upload of listUnusedUploads(unusedCutoff, client)) {
      if (options.dryRun || deleteUnusedUpload(upload.id, client)) {
        result.expiredUploads += 1;
        removeExpiredFile(upload.id, upload.storagePath);
      }
    }
    if (retentionDays > 0) {
      for (const upload of listExpiredUploads(retentionCutoff, client)) {
        if (options.dryRun || expireUpload(upload.id, retentionCutoff, new Date(now).toISOString(), client)) {
          result.expiredUploads += 1;
          removeExpiredFile(upload.id, upload.storagePath);
        }
      }
    }
    for (const image of listKnownRemoteExpiryCandidates(new Date(now).toISOString(), client)) {
      if (options.dryRun) {
        result.expiredImages += 1;
        continue;
      }
      if (markRemoteImageExpired(image.id, new Date(now).toISOString(), client)) {
        result.expiredImages += 1;
      }
    }
    if (retentionDays > 0) {
      for (const image of listRetentionCandidates(retentionCutoff, client)) {
        if (options.dryRun) {
          result.expiredImages += 1;
          continue;
        }
        const removed = markImageExpiredIfUnfavorited(
          image.id,
          new Date(now).toISOString(),
          client,
        );
        if (removed) {
          result.expiredImages += 1;
          removeExpiredFile(image.id, removed.storagePath);
        }
      }
    }

    const referencedStagingIds = stagedIdsFromSnapshots(
      listGenerationJobResultSnapshots(client),
    );
    for (const absolute of walkFiles(root)) {
      const relative = toPortableStoragePath(path.relative(root, absolute));
      if (isStorageInternalPath(relative)) continue;
      const stagingPrefix = '.staging/';
      if (relative.startsWith(stagingPrefix)) {
        const match = /^([0-9a-f-]{36})\.[a-z0-9]+$/i.exec(path.basename(relative));
        if (match && referencedStagingIds.has(match[1]!)) continue;
      } else if (referenced.has(relative)) {
        continue;
      }
      const stat = fs.statSync(absolute);
      if (now - stat.mtimeMs < orphanGraceMs) continue;
      if (options.dryRun) {
        result.deletedOrphans += 1;
        continue;
      }
      const entityId = storagePathHash(relative);
      try {
        fs.rmSync(absolute, { force: true });
        result.deletedOrphans += 1;
        logSafeEvent({
          event: 'storage.file_removed',
          runId,
          mediaKind: relative.startsWith(stagingPrefix)
            ? 'staging'
            : relative.endsWith('.mp4') ? 'video' : 'orphan',
          entityId,
          reason: 'orphan',
          pathHash: entityId,
        });
      } catch {
        result.failures += 1;
        logSafeEvent({
          event: 'storage.file_remove_failed',
          runId,
          entityId,
          code: 'REMOVE_FAILED',
        });
      }
    }
    return result;
  } finally {
    lock.release();
    logSafeEvent({
      event: 'storage.cleanup_completed',
      runId,
      expiredImages: result.expiredImages,
      expiredUploads: result.expiredUploads,
      deletedFiles: result.deletedFiles,
      deletedOrphans: result.deletedOrphans,
      failures: result.failures,
    });
  }
}
