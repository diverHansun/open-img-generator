import { MAX_8K_IMAGE_BYTES } from '../../media-output/size-limits';
import { INPUT_IMAGE_FORMATS, type ImageInputLimits } from '../types';
import {
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';

export type GoogleImageProfile = Readonly<{
  /** Uppercase `K` tiers; `512` is the 0.5K tier. */
  imageSizes: readonly string[];
  defaultImageSize: string;
  defaultAspectRatio: string;
}>;

const ASPECT_RATIOS = [
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
] as const;

// Nano Banana 2 family adds the extreme panorama and strip ratios.
export const EXTENDED_GEMINI_ASPECT_RATIOS = [...ASPECT_RATIOS, '1:4', '4:1', '1:8', '8:1'] as const;

export const GEMINI_INLINE_INPUT_LIMITS: ImageInputLimits = {
  encoding: 'base64',
  formats: INPUT_IMAGE_FORMATS,
  maxBytes: 20_000_000,
  // Leave 256 KiB of the 20 MB JSON request for the prompt (at most 32 Ki UTF-16
  // units, 6 bytes each when escaped), the 14 part headers and generation config.
  maxTotalBytes: 20_000_000 - 256 * 1024,
};

function geminiSpec(
  model: string,
  displayName: string,
  options: {
    imageInput?: { maxImages: number };
    aspectRatios: readonly string[];
    imageSizes: readonly string[];
  },
): ProviderModelSpec<GoogleImageProfile> {
  return {
    capabilities: {
      providerId: 'google',
      model,
      displayName,
      modes: options.imageInput ? ['text-to-image', 'image-to-image'] : ['text-to-image'],
      ...(options.imageInput && { imageInput: options.imageInput }),
      // Gemini image models return a single image per request.
      maxCount: 1,
      supportedSizes: [...options.imageSizes],
      supportedAspectRatios: [...options.aspectRatios],
      supportsNegativePrompt: false,
      supportsSeed: false,
      protocol: 'sync',
      defaultSize: '1K',
    },
    profile: {
      imageSizes: options.imageSizes,
      defaultImageSize: '1K',
      defaultAspectRatio: '1:1',
    },
    imageInputLimits: options.imageInput && GEMINI_INLINE_INPUT_LIMITS,
    imageOutput: {
      delivery: 'inline',
      allowedRemoteHosts: [],
      ...(options.imageSizes.includes('8K') ? { maxBytes: MAX_8K_IMAGE_BYTES } : {}),
    },
  };
}

export const NANO_BANANA_3_SIZES = ['1K', '2K', '4K', '8K'] as const;
export const NANO_BANANA_3_MAX_IMAGES = 14;

const specs = [
  geminiSpec('gemini-nano-banana-3', 'Nano Banana 3', {
    imageInput: { maxImages: NANO_BANANA_3_MAX_IMAGES },
    aspectRatios: EXTENDED_GEMINI_ASPECT_RATIOS,
    imageSizes: NANO_BANANA_3_SIZES,
  }),
  geminiSpec('gemini-nano-banana-2.1', 'Nano Banana 2.1', {
    imageInput: { maxImages: 14 },
    aspectRatios: EXTENDED_GEMINI_ASPECT_RATIOS,
    imageSizes: ['1K', '2K', '4K'],
  }),
  geminiSpec('gemini-3.1-flash-image', 'Nano Banana 2', {
    imageInput: { maxImages: 14 },
    aspectRatios: EXTENDED_GEMINI_ASPECT_RATIOS,
    imageSizes: ['512', '1K', '2K', '4K'],
  }),
  geminiSpec('gemini-3-pro-image', 'Nano Banana Pro', {
    imageInput: { maxImages: 14 },
    aspectRatios: ASPECT_RATIOS,
    imageSizes: ['1K', '2K', '4K'],
  }),
  geminiSpec('gemini-3.1-flash-lite-image', 'Nano Banana 2 Lite', {
    aspectRatios: EXTENDED_GEMINI_ASPECT_RATIOS,
    imageSizes: ['1K'],
  }),
] satisfies readonly ProviderModelSpec<GoogleImageProfile>[];

export const googleModelSpecs = defineProviderModelSpecs(specs);
export const googleCapabilities = modelCapabilities(googleModelSpecs);
