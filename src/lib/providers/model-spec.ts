import { INPUT_IMAGE_FORMATS } from './types';
import type {
  ImageInputLimits,
  ProviderCapabilities,
  ProviderError,
  ProviderId,
  SubmitResult,
} from './types';

// Application memory and transport budgets for encoded data URLs, not upstream limits.
export const DATA_URL_INPUT_LIMITS: ImageInputLimits = {
  encoding: 'data-url',
  formats: INPUT_IMAGE_FORMATS,
  maxBytes: 10 * 1024 * 1024,
  maxTotalBytes: 40 * 1024 * 1024,
};

/**
 * Internal provider metadata. Profiles deliberately remain provider-specific;
 * only `capabilities` is projected into the public catalog.
 */
export type ProviderModelSpec<Profile> = Readonly<{
  capabilities: ProviderCapabilities;
  profile: Profile;
  imageInputLimits?: ImageInputLimits;
  imageOutput?: ProviderImageOutputSpec;
}>;

export type ProviderImageOutputSpec = Readonly<{
  delivery: 'inline' | 'remote' | 'mixed';
  /** Exact hosts or reviewed dot-prefixed suffixes such as `.fal.media`. */
  allowedRemoteHosts: readonly string[];
  remoteTtlMs?: number;
  /** Encoded image file cap for models that exceed the default storage budget. */
  maxBytes?: number;
}>;

function validateImageInput({ capabilities, imageInputLimits: limits }: ProviderModelSpec<unknown>) {
  const input = capabilities.imageInput;
  const enabled = capabilities.modes.includes('image-to-image');
  if (enabled !== !!input || enabled !== !!limits) {
    throw new Error(`Inconsistent image input declarations for ${capabilities.model}`);
  }
  if (!input || !limits) return;

  const integers = [
    input.maxImages, limits.maxBytes, input.maxCount ?? 1, limits.maxTotalBytes ?? 1,
    limits.maxEdge ?? 1, limits.minEdge ?? 1, limits.maxPixels ?? 1,
  ];
  const ratio = limits.maxAspectRatio ?? 1;
  if (
    integers.some(value => !Number.isSafeInteger(value) || value <= 0) ||
    (input.regionControl !== undefined && input.regionControl !== 'markup') ||
    !['base64', 'data-url'].includes(limits.encoding) ||
    !limits.formats.length || limits.formats.some(f => !INPUT_IMAGE_FORMATS.includes(f)) ||
    !Number.isFinite(ratio) || ratio < 1 ||
    (limits.minEdge ?? 1) > (limits.maxEdge ?? Infinity)
  ) {
    throw new Error(`Invalid image input limits or capabilities for ${capabilities.model}`);
  }
}

export function defineProviderModelSpecs<Profile>(
  specs: readonly ProviderModelSpec<Profile>[],
): ReadonlyMap<string, ProviderModelSpec<Profile>> {
  specs.forEach(validateImageInput);
  const entries = specs.map((spec) => [spec.capabilities.model, spec] as const);
  const modelSpecs = new Map(entries);
  if (modelSpecs.size !== specs.length) {
    throw new Error('Provider model specifications contain duplicate model IDs');
  }
  return modelSpecs;
}

export function modelCapabilities<Profile>(
  specs: ReadonlyMap<string, ProviderModelSpec<Profile>>,
): ProviderCapabilities[] {
  return Array.from(specs.values(), (spec) => spec.capabilities);
}

export function modelCapabilityMap<Profile>(
  specs: ReadonlyMap<string, ProviderModelSpec<Profile>>,
): Map<string, ProviderCapabilities> {
  return new Map(
    Array.from(specs, ([model, spec]) => [model, spec.capabilities] as const),
  );
}

export function unsupportedModelError(providerId: ProviderId): ProviderError {
  return {
    code: 'INVALID_REQUEST',
    message: `Unsupported model for provider ${providerId}`,
    retryable: false,
    httpStatus: 400,
    disposition: 'not_started',
    diagnostic: {
      providerId,
      category: 'model_or_endpoint',
      providerCode: 'unsupported_model',
    },
  };
}

export function unsupportedModelSubmitResult(providerId: ProviderId): SubmitResult {
  return { kind: 'failed', error: unsupportedModelError(providerId) };
}
