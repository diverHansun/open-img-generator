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
const EXTENDED_ASPECT_RATIOS = [...ASPECT_RATIOS, '1:4', '4:1', '1:8', '8:1'] as const;

function geminiSpec(
  model: string,
  displayName: string,
  options: {
    aspectRatios: readonly string[];
    imageSizes: readonly string[];
  },
): ProviderModelSpec<GoogleImageProfile> {
  return {
    capabilities: {
      providerId: 'google',
      model,
      displayName,
      modes: ['text-to-image'],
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
    imageOutput: { delivery: 'inline', allowedRemoteHosts: [] },
  };
}

const specs = [
  geminiSpec('gemini-nano-banana-2.1', 'Nano Banana 2.1', {
    aspectRatios: EXTENDED_ASPECT_RATIOS,
    imageSizes: ['1K', '2K', '4K'],
  }),
  geminiSpec('gemini-3.1-flash-image', 'Nano Banana 2', {
    aspectRatios: EXTENDED_ASPECT_RATIOS,
    imageSizes: ['512', '1K', '2K', '4K'],
  }),
  geminiSpec('gemini-3-pro-image', 'Nano Banana Pro', {
    aspectRatios: ASPECT_RATIOS,
    imageSizes: ['1K', '2K', '4K'],
  }),
  geminiSpec('gemini-3.1-flash-lite-image', 'Nano Banana 2 Lite', {
    aspectRatios: EXTENDED_ASPECT_RATIOS,
    imageSizes: ['1K'],
  }),
] satisfies readonly ProviderModelSpec<GoogleImageProfile>[];

export const googleModelSpecs = defineProviderModelSpecs(specs);
export const googleCapabilities = modelCapabilities(googleModelSpecs);
