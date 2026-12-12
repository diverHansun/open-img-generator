import { MAX_8K_IMAGE_BYTES } from '../../media-output/size-limits';
import type { ProviderCapabilities } from '../types';
import {
  DATA_URL_INPUT_LIMITS,
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';
import {
  EXTENDED_GEMINI_ASPECT_RATIOS, NANO_BANANA_3_MAX_IMAGES, NANO_BANANA_3_SIZES,
} from './google';

export type FalImageProfile =
  | Readonly<{
      kind: 'flux-image-size';
      defaultSize: string;
      aspectRatioSizes: Readonly<Record<string, string>>;
      allowedProviderOptions: readonly string[];
      supportsCount: boolean;
      supportsNegativePrompt: boolean;
    }>
  | Readonly<{
      kind: 'gpt-image-size';
      defaultSize: string;
      aspectRatioSizes: Readonly<Record<string, string>>;
      supportedSizes: readonly string[];
      supportedAspectRatios: readonly string[];
      maxCount: number;
      qualityValues: readonly string[];
      defaultQuality: string;
      backgroundValues?: readonly string[];
      defaultBackground?: string;
    }>
  | Readonly<{
      kind: 'flux3-aspect-ratio';
      defaultAspectRatio: string;
      defaultResolution: string;
      supportedResolutions: readonly string[];
    }>
  | Readonly<{
      kind: 'banana-aspect-ratio';
      defaultAspectRatio: string;
      defaultResolution?: string;
      supportedResolutions: readonly string[];
      safetyToleranceValues: readonly string[];
      editEndpoint?: string;
    }>;

const FAL_IMAGE_SIZES = [
  'square_hd',
  'square',
  'portrait_4_3',
  'portrait_16_9',
  'landscape_4_3',
  'landscape_16_9',
] as const;

const FAL_ASPECT_RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16'] as const;
const FAL_ASPECT_RATIO_SIZES = {
  '1:1': 'square_hd',
  '4:3': 'landscape_4_3',
  '3:4': 'portrait_4_3',
  '16:9': 'landscape_16_9',
  '9:16': 'portrait_16_9',
} as const;

const GPT_IMAGE_2_SIZES = [
  'square_hd',
  'square',
  'portrait_4_3',
  'portrait_16_9',
  'landscape_4_3',
  'landscape_16_9',
  'auto',
] as const;
const GPT_IMAGE_2_ASPECT_RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16'] as const;
const GPT_IMAGE_2_ASPECT_RATIO_SIZES = {
  '1:1': 'square_hd',
  '4:3': 'landscape_4_3',
  '3:4': 'portrait_4_3',
  '16:9': 'landscape_16_9',
  '9:16': 'portrait_16_9',
} as const;

function fluxSpec(
  model: string,
  displayName: string,
  options: {
    maxCount: number;
    supportsNegativePrompt?: boolean;
    allowedProviderOptions?: readonly string[];
  },
): ProviderModelSpec<FalImageProfile> {
  return {
    capabilities: {
      providerId: 'fal',
      model,
      displayName,
      modes: ['text-to-image'],
      maxCount: options.maxCount,
      supportedSizes: [...FAL_IMAGE_SIZES],
      supportedAspectRatios: [...FAL_ASPECT_RATIOS],
      supportsNegativePrompt: options.supportsNegativePrompt ?? false,
      supportsSeed: true,
      protocol: 'async',
      defaultSize: 'square_hd',
    },
    profile: {
      kind: 'flux-image-size',
      defaultSize: 'square_hd',
      aspectRatioSizes: FAL_ASPECT_RATIO_SIZES,
      allowedProviderOptions: options.allowedProviderOptions ?? [],
      supportsCount: options.maxCount > 1,
      supportsNegativePrompt: options.supportsNegativePrompt ?? false,
    },
    imageOutput: {
      delivery: 'remote',
      allowedRemoteHosts: ['.fal.media', '.fal.ai'],
    },
  };
}

function bananaSpec(
  model: string,
  displayName: string,
  options: {
    defaultAspectRatio: string;
    supportedAspectRatios: string[];
    supportedResolutions: string[];
    defaultResolution?: string;
    maxCount?: number;
    safetyToleranceValues?: string[];
    editEndpoint?: string;
  },
): ProviderModelSpec<FalImageProfile> {
  return {
    capabilities: {
      providerId: 'fal',
      model,
      displayName,
      modes: options.editEndpoint ? ['text-to-image', 'image-to-image'] : ['text-to-image'],
      ...(options.editEndpoint && { imageInput: { maxImages: NANO_BANANA_3_MAX_IMAGES } }),
      maxCount: options.maxCount ?? 4,
      supportedSizes: options.supportedResolutions,
      supportedAspectRatios: options.supportedAspectRatios,
      supportsNegativePrompt: false,
      supportsSeed: true,
      protocol: 'async',
      defaultSize: options.defaultResolution ?? options.supportedResolutions[0] ?? '1K',
    },
    profile: {
      kind: 'banana-aspect-ratio',
      editEndpoint: options.editEndpoint,
      defaultAspectRatio: options.defaultAspectRatio,
      ...(options.supportedResolutions.length > 0
        ? { defaultResolution: options.defaultResolution ?? options.supportedResolutions[0] }
        : {}),
      supportedResolutions: options.supportedResolutions,
      safetyToleranceValues: options.safetyToleranceValues ?? ['1', '2', '3', '4', '5', '6'],
    },
    imageInputLimits: options.editEndpoint ? DATA_URL_INPUT_LIMITS : undefined,
    imageOutput: {
      delivery: 'remote',
      allowedRemoteHosts: ['.fal.media', '.fal.ai'],
      ...(options.supportedResolutions.includes('8K') ? { maxBytes: MAX_8K_IMAGE_BYTES } : {}),
    },
  };
}

// FLUX 3 takes an aspect ratio plus a resolution tier, renders one image per
// request, and has no seed (fal OpenAPI schema, 2026-11-09).
const FLUX_3_ASPECT_RATIOS = [
  '21:9', '2:1', '16:9', '3:2', '7:5', '4:3', '5:4', '1:1', '4:5', '3:4', '5:7', '2:3', '9:16', '1:2',
] as const;
const FLUX_3_RESOLUTIONS = ['768sq', '1k', '1.5k', '2k', '4k'] as const;

function flux3Spec(model: string, displayName: string): ProviderModelSpec<FalImageProfile> {
  return {
    capabilities: {
      providerId: 'fal',
      model,
      displayName,
      modes: ['text-to-image'],
      maxCount: 1,
      supportedSizes: [...FLUX_3_RESOLUTIONS],
      supportedAspectRatios: [...FLUX_3_ASPECT_RATIOS],
      supportsNegativePrompt: false,
      supportsSeed: false,
      protocol: 'async',
      defaultSize: '1k',
    },
    profile: {
      kind: 'flux3-aspect-ratio',
      defaultAspectRatio: '1:1',
      defaultResolution: '1k',
      supportedResolutions: FLUX_3_RESOLUTIONS,
    },
    imageOutput: {
      delivery: 'remote',
      allowedRemoteHosts: ['.fal.media', '.fal.ai'],
    },
  };
}

function gptImageSpec(
  model: string,
  displayName: string,
  options: {
    defaultSize: string;
    supportedSizes: readonly string[];
    supportedAspectRatios: readonly string[];
    aspectRatioSizes: Readonly<Record<string, string>>;
    maxCount: number;
    qualityValues: readonly string[];
    defaultQuality: string;
    backgroundValues?: readonly string[];
    defaultBackground?: string;
  },
): ProviderModelSpec<FalImageProfile> {
  return {
    capabilities: {
      providerId: 'fal',
      model,
      displayName,
      modes: ['text-to-image'],
      maxCount: options.maxCount,
      supportedSizes: [...options.supportedSizes],
      supportedAspectRatios: [...options.supportedAspectRatios],
      supportsNegativePrompt: false,
      supportsSeed: false,
      protocol: 'async',
      defaultSize: options.defaultSize,
    },
    profile: {
      kind: 'gpt-image-size',
      defaultSize: options.defaultSize,
      aspectRatioSizes: options.aspectRatioSizes,
      supportedSizes: options.supportedSizes,
      supportedAspectRatios: options.supportedAspectRatios,
      maxCount: options.maxCount,
      qualityValues: options.qualityValues,
      defaultQuality: options.defaultQuality,
      ...(options.backgroundValues ? { backgroundValues: options.backgroundValues } : {}),
      ...(options.defaultBackground ? { defaultBackground: options.defaultBackground } : {}),
    },
    imageOutput: {
      delivery: 'remote',
      allowedRemoteHosts: ['.fal.media', '.fal.ai'],
    },
  };
}

const specs = [
  fluxSpec('fal-ai/flux/schnell', 'FLUX Schnell', { maxCount: 4 }),
  gptImageSpec('openai/gpt-image-2', 'GPT Image 2', {
    defaultSize: 'landscape_4_3',
    supportedSizes: GPT_IMAGE_2_SIZES,
    supportedAspectRatios: GPT_IMAGE_2_ASPECT_RATIOS,
    aspectRatioSizes: GPT_IMAGE_2_ASPECT_RATIO_SIZES,
    maxCount: 1,
    qualityValues: ['auto', 'low', 'medium', 'high'],
    defaultQuality: 'high',
  }),
  bananaSpec('google/nano-banana-3', 'Nano Banana 3', {
    defaultAspectRatio: 'auto',
    supportedAspectRatios: ['auto', ...EXTENDED_GEMINI_ASPECT_RATIOS],
    supportedResolutions: [...NANO_BANANA_3_SIZES],
    maxCount: 1,
    editEndpoint: 'google/nano-banana-3/edit',
  }),
  bananaSpec('fal-ai/nano-banana', 'Nano Banana', {
    defaultAspectRatio: '1:1',
    supportedAspectRatios: [
      '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16',
    ],
    supportedResolutions: [],
  }),
  bananaSpec('google/nano-banana-lite', 'Nano Banana Lite', {
    defaultAspectRatio: 'auto',
    supportedAspectRatios: [
      '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3',
      '9:16', '4:1', '1:4', '8:1', '1:8',
    ],
    supportedResolutions: [],
  }),
  bananaSpec('fal-ai/nano-banana-2', 'Nano Banana 2', {
    defaultAspectRatio: 'auto',
    supportedAspectRatios: [
      '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3',
      '9:16', '4:1', '1:4', '8:1', '1:8',
    ],
    supportedResolutions: ['0.5K', '1K', '2K', '4K'],
    defaultResolution: '1K',
  }),
  bananaSpec('fal-ai/nano-banana-pro', 'Nano Banana Pro', {
    defaultAspectRatio: '1:1',
    supportedAspectRatios: [
      '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16',
    ],
    supportedResolutions: ['1K', '2K', '4K'],
    defaultResolution: '1K',
  }),
  flux3Spec('blackforestlabs/flux-3/text-to-image', 'FLUX 3 Image'),
  fluxSpec('fal-ai/flux-2', 'FLUX 2 Dev', {
    maxCount: 4,
    allowedProviderOptions: [
      'guidance_scale',
      'num_inference_steps',
      'acceleration',
      'enable_prompt_expansion',
      'enable_safety_checker',
      'output_format',
    ],
  }),
  fluxSpec('fal-ai/flux-2-pro', 'FLUX 2 Pro', {
    maxCount: 1,
    allowedProviderOptions: [
      'safety_tolerance',
      'enable_safety_checker',
      'output_format',
    ],
  }),
  fluxSpec('fal-ai/flux-2-flex', 'FLUX 2 Flex', {
    maxCount: 1,
    allowedProviderOptions: [
      'safety_tolerance',
      'enable_safety_checker',
      'output_format',
      'guidance_scale',
      'num_inference_steps',
    ],
  }),
  // The public 4B endpoint is the distilled four-step model. Fal's full-CFG
  // variant is explicitly named `/base`; there is no `/distilled` endpoint.
  fluxSpec('fal-ai/flux-2/klein/4b', 'FLUX 2 Klein 4B', {
    maxCount: 4,
    allowedProviderOptions: [
      'num_inference_steps',
      'enable_safety_checker',
      'output_format',
    ],
  }),
  fluxSpec('fal-ai/flux-2/klein/4b/base', 'FLUX 2 Klein 4B Base', {
    maxCount: 4,
    supportsNegativePrompt: true,
    allowedProviderOptions: [
      'guidance_scale',
      'num_inference_steps',
      'acceleration',
      'enable_safety_checker',
      'output_format',
    ],
  }),
] satisfies readonly ProviderModelSpec<FalImageProfile>[];

export const falModelSpecs = defineProviderModelSpecs(specs);
export const falCapabilities = modelCapabilities(falModelSpecs);
