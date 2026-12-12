import type {
  GenerationTarget,
  ProviderCapabilities,
  ProviderId,
  ProviderInfo,
  ProviderMode,
  SubmitGenerationPayload,
} from './types';

/** The `providerOptions` key a provider's adapter reads for its output size tier. */
export type ResolutionOptionKey = 'imageSize' | 'resolution' | 'size';

export type ResolutionChoice = {
  /** Sent verbatim as `providerOptions[optionKey]`, in the casing the adapters accept. */
  value: string;
  label: string;
};

export type ResolutionControl = {
  optionKey: ResolutionOptionKey;
  choices: ResolutionChoice[];
};

export type GenerationControls = {
  aspectRatios: string[];
  /** Quality tiers every selected target accepts; empty hides the control. */
  qualities: string[];
  maxCount: number;
  canSetSeed: boolean;
  canSetNegativePrompt: boolean;
  /** Image-to-image only: the smallest input limit of the selected targets; 0 otherwise. */
  maxImages: number;
  /**
   * Size tiers every selected target reads from the same option key; null
   * hides the control. `providerOptions` is shared by all targets of one
   * generation, so a key one target does not read is never offered.
   */
  resolution: ResolutionControl | null;
};

/**
 * Which option key each provider adapter reads for its size tier. Doubao
 * copies unknown option keys straight into the Ark body, so a foreign key
 * must never reach it. xAI lowercases the value itself; the others match
 * the declared tier exactly.
 */
const RESOLUTION_OPTIONS: Partial<Record<ProviderId, { key: ResolutionOptionKey; caseInsensitive?: true }>> = {
  google: { key: 'imageSize' },
  zenmux: { key: 'imageSize' },
  fal: { key: 'resolution' },
  openrouter: { key: 'resolution' },
  xai: { key: 'resolution', caseInsensitive: true },
  doubao: { key: 'size' },
};

// Tiers such as 1K, 1.5k, 0.5K, 512, 512px or 768sq. Pixel pairs (1024x1024),
// fal size names (square_hd) and video tiers (720p) are not tiers.
const SIZE_TIER = /^\d+(?:\.\d+)?(?:k|px|sq)?$/i;

type TargetTiers = { key: ResolutionOptionKey; caseInsensitive: boolean; tiers: string[] };

function targetTiers(capability: ProviderCapabilities): TargetTiers | null {
  const rule = RESOLUTION_OPTIONS[capability.providerId];
  if (!rule || (capability.mediaKind ?? 'image') !== 'image') return null;
  const tiers = capability.supportedSizes;
  if (tiers.length === 0 || !tiers.every((tier) => SIZE_TIER.test(tier))) return null;
  return { key: rule.key, caseInsensitive: rule.caseInsensitive === true, tiers };
}

function tierLabel(value: string): string {
  return value.replace(/k$/, 'K');
}

export function deriveResolutionControl(
  capabilities: ProviderCapabilities[],
): ResolutionControl | null {
  const perTarget = capabilities.map(targetTiers);
  if (perTarget.length === 0 || perTarget.some((item) => item === null)) return null;
  const targets = perTarget as TargetTiers[];
  const optionKey = targets[0]!.key;
  if (targets.some((item) => item.key !== optionKey)) return null;

  const choices: ResolutionChoice[] = [];
  for (const candidate of targets[0]!.tiers) {
    const normalized = candidate.toUpperCase();
    const matches = targets.map((item) =>
      item.tiers.find((tier) => tier.toUpperCase() === normalized));
    if (matches.some((match) => match === undefined)) continue;
    // Case-sensitive targets must agree on one spelling; xAI accepts any.
    const exact = new Set(
      matches.filter((_, index) => !targets[index]!.caseInsensitive) as string[],
    );
    if (exact.size > 1) continue;
    const value = exact.size === 1 ? [...exact][0]! : candidate;
    choices.push({ value, label: tierLabel(value) });
  }
  return choices.length > 0 ? { optionKey, choices } : null;
}

/** The `providerOptions` for a chosen tier; '' keeps every model's default. */
export function resolutionProviderOptions(
  control: ResolutionControl | null,
  value: string,
): Record<string, string> | null {
  if (!control || !value) return null;
  return control.choices.some((choice) => choice.value === value)
    ? { [control.optionKey]: value }
    : null;
}

/** A model appears in image-to-image only when it declares an image input limit. */
export function acceptsImageInput(capability: ProviderCapabilities): boolean {
  return Boolean(capability.imageInput) && capability.modes.includes('image-to-image');
}

function modeMaxCount(capability: ProviderCapabilities, mode: ProviderMode): number {
  if (mode !== 'image-to-image') return capability.maxCount;
  return Math.min(capability.maxCount, capability.imageInput?.maxCount ?? capability.maxCount);
}

export function capabilitiesForTargets(
  providers: ProviderInfo[],
  targets: GenerationTarget[],
): ProviderCapabilities[] {
  const lookup = new Map<string, ProviderCapabilities>();
  for (const provider of providers) {
    for (const model of provider.models) {
      lookup.set(`${provider.id}:${model.model}`, model);
    }
  }

  return targets.map((target) => {
    const capability = lookup.get(`${target.provider}:${target.model}`);
    if (!capability) {
      throw new Error(`Selected target is no longer enabled: ${target.provider}:${target.model}`);
    }
    return capability;
  });
}

function intersection(values: string[][]): string[] {
  if (values.length === 0) return [];
  return values[0]!.filter((value) => values.every((other) => other.includes(value)));
}

export function deriveGenerationControls(
  providers: ProviderInfo[],
  targets: GenerationTarget[],
  mode: ProviderMode = 'text-to-image',
): GenerationControls {
  const capabilities = capabilitiesForTargets(providers, targets);
  if (capabilities.length === 0) {
    return {
      aspectRatios: [],
      qualities: [],
      maxCount: 0,
      canSetSeed: false,
      canSetNegativePrompt: false,
      maxImages: 0,
      resolution: null,
    };
  }

  return {
    aspectRatios: intersection(capabilities.map((item) => item.supportedAspectRatios)),
    qualities: intersection(capabilities.map((item) => item.supportedQualities ?? [])),
    // The API validates each target against its declared maxCount. Use the
    // same shared ceiling here so the UI neither hides valid sync batches nor
    // offers a count that one selected model will reject.
    maxCount: Math.min(...capabilities.map((item) => modeMaxCount(item, mode))),
    canSetSeed: capabilities.every((item) => item.supportsSeed),
    canSetNegativePrompt: capabilities.every((item) => item.supportsNegativePrompt),
    maxImages: mode === 'image-to-image'
      ? Math.min(...capabilities.map((item) => item.imageInput?.maxImages ?? 0))
      : 0,
    resolution: deriveResolutionControl(capabilities),
  };
}

export function buildSubmitGenerationRequest(
  request: SubmitGenerationPayload,
  providers: ProviderInfo[],
): SubmitGenerationPayload {
  if (request.targets.length === 0) {
    throw new Error('At least one target must be selected');
  }
  const controls = deriveGenerationControls(providers, request.targets, request.mode);
  if (request.aspectRatio && !controls.aspectRatios.includes(request.aspectRatio)) {
    throw new Error(`Aspect ratio is not shared by all selected targets: ${request.aspectRatio}`);
  }
  if (request.count != null && request.count > controls.maxCount) {
    throw new Error(`Count exceeds selected target limit: ${controls.maxCount}`);
  }
  if (request.count != null && (!Number.isInteger(request.count) || request.count < 1)) {
    throw new Error('Count must be a positive integer');
  }
  if (request.negativePrompt && !controls.canSetNegativePrompt) {
    throw new Error('Negative prompt is not supported by every selected target');
  }
  if (request.seed != null && !controls.canSetSeed) {
    throw new Error('Seed is not supported by every selected target');
  }
  if (request.quality != null && !controls.qualities.includes(request.quality)) {
    throw new Error(`Quality is not shared by all selected targets: ${request.quality}`);
  }
  const resolutionKeys = (['imageSize', 'resolution', 'size'] as const)
    .filter((key) => request.providerOptions && Object.hasOwn(request.providerOptions, key));
  for (const key of resolutionKeys) {
    const value = request.providerOptions![key];
    if (
      controls.resolution?.optionKey !== key ||
      !controls.resolution.choices.some((choice) => choice.value === value)
    ) {
      throw new Error(`Resolution is not shared by all selected targets: ${key}`);
    }
  }
  if (request.inputs && request.inputs.length > controls.maxImages) {
    throw new Error(`Input images exceed selected target limit: ${controls.maxImages}`);
  }
  return { ...request, targets: [...request.targets] };
}
