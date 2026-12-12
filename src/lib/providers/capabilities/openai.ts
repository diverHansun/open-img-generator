import {
  DATA_URL_INPUT_LIMITS,
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';

export type OpenAiImageProfile = Readonly<{
  defaultSize: string;
  aspectRatioSizes: Readonly<Record<string, string>>;
  allowedProviderOptions: readonly string[];
}>;

/**
 * Quality tiers for GPT Image 2.5 and 2.6; `xhigh` and `max` are slow and
 * costly. OpenAI documents the two extra tiers for 2.5; OpenRouter's catalog
 * (synced from OpenAI) declares the same set for 2.6.
 */
export const GPT_IMAGE_QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];

// Custom sizes must be multiples of 16 with a 1:3–3:1 ratio and at least
// 655,360 pixels; these stay at or near the 1536px standard sizes.
export const GPT_IMAGE_25_ASPECT_RATIO_SIZES: Readonly<Record<string, string>> = {
  '1:1': '1024x1024',
  '3:2': '1536x1024',
  '2:3': '1024x1536',
  '4:3': '1280x960',
  '3:4': '960x1280',
  '16:9': '1536x864',
  '9:16': '864x1536',
  '21:9': '1792x768',
};

const GPT_IMAGE_25_PROFILE: OpenAiImageProfile = {
  defaultSize: '1024x1024',
  aspectRatioSizes: GPT_IMAGE_25_ASPECT_RATIO_SIZES,
  allowedProviderOptions: ['background', 'moderation', 'output_format', 'output_compression'],
};

// GPT Image 2.6 keeps the 2.5 size rules and adds `complexity` (low/medium/
// high planning effort, default high) next to the rendering `quality`.
const GPT_IMAGE_26_PROFILE: OpenAiImageProfile = {
  ...GPT_IMAGE_25_PROFILE,
  allowedProviderOptions: [...GPT_IMAGE_25_PROFILE.allowedProviderOptions, 'complexity'],
};

function gptImageSpec(
  model: string,
  displayName: string,
  profile: OpenAiImageProfile,
): ProviderModelSpec<OpenAiImageProfile> {
  return {
    capabilities: {
      providerId: 'openai',
      model,
      displayName,
      modes: ['text-to-image', 'image-to-image'],
      imageInput: { maxImages: 16, regionControl: 'markup' },
      // The API allows 10, but the inline response ceiling and the sync
      // timeout budget are sized for a handful of full-resolution images.
      maxCount: 4,
      supportedSizes: Object.values(profile.aspectRatioSizes),
      supportedAspectRatios: Object.keys(profile.aspectRatioSizes),
      supportsNegativePrompt: false,
      supportsSeed: false,
      supportedQualities: [...GPT_IMAGE_QUALITIES],
      protocol: 'sync',
      defaultSize: profile.defaultSize,
    },
    profile,
    imageInputLimits: DATA_URL_INPUT_LIMITS,
    imageOutput: { delivery: 'inline', allowedRemoteHosts: [] },
  };
}

const specs = [
  gptImageSpec('gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst', GPT_IMAGE_26_PROFILE),
  gptImageSpec('gpt-image-2.6-flare', 'GPT Image 2.6 Flare', GPT_IMAGE_26_PROFILE),
  gptImageSpec('gpt-image-2.5-sunburst', 'GPT Image 2.5 Sunburst', GPT_IMAGE_25_PROFILE),
  gptImageSpec('gpt-image-2.5-flare', 'GPT Image 2.5 Flare', GPT_IMAGE_25_PROFILE),
] satisfies readonly ProviderModelSpec<OpenAiImageProfile>[];

export const openaiModelSpecs = defineProviderModelSpecs(specs);
export const openaiCapabilities = modelCapabilities(openaiModelSpecs);
