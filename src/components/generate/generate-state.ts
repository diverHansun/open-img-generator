import type { GenerateMode } from '@/lib/routes';
import { isRetiredModel } from '@/lib/providers/retired-models';
import {
  acceptsImageInput,
  type GenerationStatus,
  type GenerationTarget,
  type GenerationView,
  type ModelPreference,
  type ProviderInfo,
  type ResolutionControl,
} from '@/lib/web-client';

export type AvailableModelTarget = {
  target: GenerationTarget;
  providerName: string;
  displayName: string;
  protocol: 'sync' | 'async';
  /** Declared `imageInput.regionControl`: the model can follow annotations. */
  regionControl: boolean;
};

/** Image-to-image lists only models that declare image input; nothing is hard-coded. */
export function buildAvailableModelTargets(
  providers: ProviderInfo[],
  preferences: ModelPreference[],
  mode: GenerateMode = 'text-to-image',
): AvailableModelTarget[] {
  const preferenceLookup = new Map(
    preferences.map((item) => [item.provider + ':' + item.model, item.enabled]),
  );
  return providers.flatMap((provider) =>
    provider.models
      .filter(
        (model) =>
          (model.mediaKind ?? 'image') === 'image' &&
          preferenceLookup.get(provider.id + ':' + model.model) !== false &&
          (mode !== 'image-to-image' || acceptsImageInput(model)),
      )
      .map((model) => ({
        target: { provider: provider.id, model: model.model },
        providerName: provider.displayName,
        displayName: model.displayName,
        protocol: model.protocol,
        regionControl: Boolean(model.imageInput?.regionControl),
      })),
  );
}

/** First visit to image-to-image: GPT Image 2.6 Sunburst, OpenAI direct before OpenRouter. */
const DEFAULT_IMAGE_MODEL_KEYS = [
  'openai:gpt-image-2.6-sunburst',
  'openrouter:openai/gpt-image-2.6-sunburst',
];

function targetKey(model: AvailableModelTarget): string {
  return model.target.provider + ':' + model.target.model;
}

/**
 * The image-to-image selection after (re)loading the model list: keeps what is
 * still enabled, else falls back to the default. Stays null while there is
 * nothing to select, so a later Sunburst setup still gets picked by default.
 *
 * null means no choice was ever made (first visit); an empty list is a made
 * choice of nothing. A choice emptied by retirement stays empty, now and after
 * every reload: the default is another, possibly paid, provider and must never
 * stand in silently for a model the user picked.
 */
export function resolveImageModelKeys(
  current: readonly string[] | null,
  saved: readonly string[] | null,
  imageModels: AvailableModelTarget[],
): string[] | null {
  const available = new Set(imageModels.map(targetKey));
  const chosen = current ?? saved;
  const kept = (chosen ?? []).filter((key) => available.has(key));
  if (kept.length > 0) return kept;
  if (chosen && (chosen.length === 0 || retiredModelKeys(chosen).length > 0)) return [];
  const fallback = defaultImageModelKeys(imageModels);
  if (fallback.length > 0) return fallback;
  // Drop stale keys from the live draft, but never invent a saved empty choice.
  return current ? [] : null;
}

export function defaultImageModelKeys(models: AvailableModelTarget[]): string[] {
  const available = new Set(models.map((model) => model.target.provider + ':' + model.target.model));
  const key = DEFAULT_IMAGE_MODEL_KEYS.find((candidate) => available.has(candidate));
  return key ? [key] : [];
}

/** Browser storage for the generate settings; the image editor reads them too. */
export function generateConfigurationStorageKey(projectId: string): string {
  return 'generateConfiguration:' + projectId;
}

/** The session Generate last used in a project. */
export function lastSessionStorageKey(projectId: string): string {
  return 'lastSession:' + projectId;
}

/** The editor also needs the active session before the first manual switch. */
export function restoreGenerateSession(projectId: string, sessions: readonly { id: string }[]): string {
  const key = lastSessionStorageKey(projectId);
  const fallback = sessions[0]?.id ?? '';
  try {
    const stored = window.localStorage.getItem(key);
    if (stored && sessions.some((session) => session.id === stored)) return stored;
    if (fallback) window.localStorage.setItem(key, fallback);
    else if (stored) window.localStorage.removeItem(key);
  } catch {
    // A blocked localStorage must not make Generate unusable.
  }
  return fallback;
}

export type GenerateConfiguration = {
  selectedKeys: string[];
  /** Image-to-image keeps its own selection; null until first chosen. */
  imageSelectedKeys: string[] | null;
  aspectRatio: string;
  /** Image-to-image ratio; '' follows the main image (or the model default). */
  imageAspectRatio: string;
  roleNote: boolean;
  /** '' leaves the tier to the provider default. */
  quality: string;
  /** Output size tier, e.g. 2K or 8K; '' keeps each model's default. */
  resolution: string;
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

/** Keeps a remembered size tier only while every selected target still offers it. */
export function normalizeResolution(current: string, control: ResolutionControl | null): string {
  if (!current || !control) return '';
  return control.choices.some((choice) => choice.value === current) ? current : '';
}

/**
 * Saved model keys that point at a retired model. They are dropped from the
 * selection on restore; the page names them once so the user picks again.
 */
export function retiredModelKeys(keys: readonly (string | null | undefined)[]): string[] {
  const retired = new Set<string>();
  for (const key of keys) {
    if (!key) continue;
    const separator = key.indexOf(':');
    if (separator <= 0) continue;
    if (isRetiredModel(key.slice(0, separator), key.slice(separator + 1))) retired.add(key);
  }
  return [...retired];
}

/** The model ID of a `provider:model` key, for naming a retired selection. */
export function modelIdOfKey(key: string): string {
  const separator = key.indexOf(':');
  return separator > 0 ? key.slice(separator + 1) : key;
}

/** Reads the raw saved model keys, before restore filters out unavailable ones. */
export function savedModelKeys(serialized: string | null): string[] {
  if (!serialized) return [];
  try {
    const candidate: unknown = JSON.parse(serialized);
    if (!candidate || typeof candidate !== 'object') return [];
    const { selectedKeys, imageSelectedKeys } = candidate as Partial<GenerateConfiguration>;
    return [selectedKeys, imageSelectedKeys]
      .flatMap((keys) => (Array.isArray(keys) ? keys : []))
      .filter((key): key is string => typeof key === 'string');
  } catch {
    return [];
  }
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
    imageSelectedKeys: null,
    aspectRatio: '',
    imageAspectRatio: '',
    roleNote: true,
    quality: '',
    resolution: '',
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
  /** Image-to-image models, which differ from the text-to-image list. */
  imageModels: AvailableModelTarget[] = models,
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
      (configuration.resolution !== undefined && typeof configuration.resolution !== 'string') ||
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
    // Fields added with image-to-image restore to defaults for older saves.
    const availableImageKeys = new Set(imageModels.map(targetKey));
    const savedImageKeys = Array.isArray(configuration.imageSelectedKeys) &&
      configuration.imageSelectedKeys.every((key) => typeof key === 'string')
      ? configuration.imageSelectedKeys
      : null;
    const keptImageKeys = savedImageKeys &&
      [...new Set(savedImageKeys.filter((key) => availableImageKeys.has(key)))];
    // An empty choice, or one emptied by retirement, stays empty. Only keys that
    // are merely disabled or unconfigured fall back to the first-visit default.
    const imageSelectedKeys = keptImageKeys &&
      (keptImageKeys.length > 0 || savedImageKeys!.length === 0 ||
        retiredModelKeys(savedImageKeys!).length > 0)
      ? keptImageKeys
      : null;
    return {
      selectedKeys: [
        ...new Set(configuration.selectedKeys.filter((key) => availableKeys.has(key))),
      ],
      imageSelectedKeys,
      aspectRatio: configuration.aspectRatio,
      imageAspectRatio: typeof configuration.imageAspectRatio === 'string'
        ? configuration.imageAspectRatio
        : '',
      roleNote: configuration.roleNote !== false,
      // Configurations saved before quality existed restore as provider default.
      quality: configuration.quality ?? '',
      resolution: configuration.resolution ?? '',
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
