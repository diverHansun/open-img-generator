import type {
  GenerationStatus,
  GenerationTarget,
  GenerationView,
  ModelPreference,
  ProviderInfo,
} from '@/lib/web-client';

export type AvailableModelTarget = {
  target: GenerationTarget;
  providerName: string;
  displayName: string;
  protocol: 'sync' | 'async';
};

export function buildAvailableModelTargets(
  providers: ProviderInfo[],
  preferences: ModelPreference[],
): AvailableModelTarget[] {
  const preferenceLookup = new Map(
    preferences.map((item) => [item.provider + ':' + item.model, item.enabled]),
  );
  return providers.flatMap((provider) =>
    provider.models
      .filter(
        (model) =>
          (model.mediaKind ?? 'image') === 'image' &&
          preferenceLookup.get(provider.id + ':' + model.model) !== false,
      )
      .map((model) => ({
        target: { provider: provider.id, model: model.model },
        providerName: provider.displayName,
        displayName: model.displayName,
        protocol: model.protocol,
      })),
  );
}

export type GenerateConfiguration = {
  selectedKeys: string[];
  aspectRatio: string;
  /** '' leaves the tier to the provider default. */
  quality: string;
  count: number;
  seed: string;
  negativePrompt: string;
};

/** Tiers that noticeably raise price and latency; the UI warns when one is chosen. */
export const SLOW_COSTLY_QUALITIES: ReadonlySet<string> = new Set(['xhigh', 'max']);

/**
 * Quality choices for the selected targets. A provider default ('') is
 * offered unless the models already expose an explicit `auto` tier.
 */
export function qualityOptions(qualities: readonly string[]): string[] {
  if (qualities.length === 0) return [];
  return qualities.includes('auto') ? [...qualities] : ['', ...qualities];
}

/** Keeps a remembered quality when still offered, else the first option. */
export function normalizeQuality(current: string, qualities: readonly string[]): string {
  const options = qualityOptions(qualities);
  if (options.includes(current)) return current;
  return options[0] ?? '';
}

/** Returns a submitted count only when the editable input is in the active range. */
export function parseGenerateCountInput(
  value: string,
  maxCount: number,
): number | null {
  if (!/^\d+$/.test(value)) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 1 && count <= maxCount
    ? count
    : null;
}

/** Keeps a persisted count valid when the selected models change. */
export function clampGenerateCount(count: number, maxCount: number): number {
  if (maxCount < 1) return 1;
  return Math.min(Math.max(count, 1), maxCount);
}

function defaultGenerateConfiguration(
  models: AvailableModelTarget[],
): GenerateConfiguration {
  return {
    selectedKeys: models
      .slice(0, 1)
      .map((model) => model.target.provider + ':' + model.target.model),
    aspectRatio: '',
    quality: '',
    count: 1,
    seed: '',
    negativePrompt: '',
  };
}

/**
 * Restores only durable composition settings. Prompt text stays transient so a
 * prior prompt is never unexpectedly submitted again after returning to Generate.
 */
export function restoreGenerateConfiguration(
  serialized: string | null,
  models: AvailableModelTarget[],
): GenerateConfiguration {
  const fallback = defaultGenerateConfiguration(models);
  if (!serialized) return fallback;

  try {
    const candidate: unknown = JSON.parse(serialized);
    if (!candidate || typeof candidate !== 'object') return fallback;
    const configuration = candidate as Partial<GenerateConfiguration>;
    if (
      !Array.isArray(configuration.selectedKeys) ||
      !configuration.selectedKeys.every((key) => typeof key === 'string') ||
      typeof configuration.aspectRatio !== 'string' ||
      (configuration.quality !== undefined && typeof configuration.quality !== 'string') ||
      typeof configuration.count !== 'number' ||
      !Number.isInteger(configuration.count) ||
      configuration.count < 1 ||
      typeof configuration.seed !== 'string' ||
      typeof configuration.negativePrompt !== 'string'
    ) {
      return fallback;
    }

    const availableKeys = new Set(
      models.map((model) => model.target.provider + ':' + model.target.model),
    );
    return {
      selectedKeys: [
        ...new Set(configuration.selectedKeys.filter((key) => availableKeys.has(key))),
      ],
      aspectRatio: configuration.aspectRatio,
      // Configurations saved before quality existed restore as provider default.
      quality: configuration.quality ?? '',
      count: configuration.count,
      seed: configuration.seed,
      negativePrompt: configuration.negativePrompt,
    };
  } catch {
    return fallback;
  }
}

export type GenerateTaskState = {
  view: 'compose' | 'stage';
  currentGenerationId: string | null;
  snapshot: GenerationView | null;
  submissionSequence: number;
};

export type GenerateTaskAction =
  | { type: 'submit-started'; sequence: number }
  | {
      type: 'submit-succeeded';
      sequence: number;
      generationId: string;
      snapshot?: GenerationView | null;
    }
  | { type: 'open-stage'; generationId: string }
  | { type: 'snapshot-received'; generationId: string; snapshot: GenerationView }
  | { type: 'back-to-compose' }
  | { type: 'dismiss-stage' };

export function createInitialGenerateTaskState(
  generationId?: string | null,
): GenerateTaskState {
  return {
    view: generationId ? 'stage' : 'compose',
    currentGenerationId: generationId ?? null,
    snapshot: null,
    submissionSequence: 0,
  };
}

export function generateTaskReducer(
  state: GenerateTaskState,
  action: GenerateTaskAction,
): GenerateTaskState {
  switch (action.type) {
    case 'submit-started':
      return { ...state, submissionSequence: action.sequence };
    case 'submit-succeeded':
      if (action.sequence !== state.submissionSequence) return state;
      return {
        ...state,
        view: 'stage',
        currentGenerationId: action.generationId,
        snapshot: action.snapshot ?? null,
      };
    case 'open-stage':
      return {
        ...state,
        view: 'stage',
        currentGenerationId: action.generationId,
        snapshot:
          state.currentGenerationId === action.generationId
            ? state.snapshot
            : null,
      };
    case 'snapshot-received':
      if (state.currentGenerationId !== action.generationId) return state;
      return { ...state, snapshot: action.snapshot };
    case 'back-to-compose':
      return { ...state, view: 'compose' };
    case 'dismiss-stage':
      // The editor stays mounted; only the result canvas and its subscription close.
      return { ...state, view: 'compose', currentGenerationId: null, snapshot: null };
  }
}

export type GenerationJobSummary = {
  pending: number;
  running: number;
  completed: number;
  failed: number;
  cancelled: number;
  imageCount: number;
  displayStatus: GenerationStatus | 'partial';
};

export function summarizeGeneration(view: GenerationView): GenerationJobSummary {
  const summary = {
    pending: 0,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const job of view.jobs) summary[job.status] += 1;
  const terminalCount = summary.completed + summary.failed + summary.cancelled;
  const displayStatus =
    terminalCount === view.jobs.length &&
    summary.completed > 0 &&
    summary.failed + summary.cancelled > 0
      ? 'partial'
      : view.status;
  return {
    ...summary,
    imageCount: view.images.length,
    displayStatus,
  };
}
