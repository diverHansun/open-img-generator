import {
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';

export type OpenAiImageProfile = Readonly<{
  defaultSize: string;
  aspectRatioSizes: Readonly<Record<string, string>>;
  allowedProviderOptions: readonly string[];
}>;

/** Quality tiers documented for GPT Image 2.5; `xhigh` and `max` are slow and costly. */
export const GPT_IMAGE_25_QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];

// Custom sizes must be multiples of 16 with a 1:3–3:1 ratio and at least
// 655,360 pixels; these stay at or near the 1536px standard sizes.
const GPT_IMAGE_25_PROFILE: OpenAiImageProfile = {
  defaultSize: '1024x1024',
  aspectRatioSizes: {
    '1:1': '1024x1024',
    '3:2': '1536x1024',
    '2:3': '1024x1536',
    '4:3': '1280x960',
    '3:4': '960x1280',
    '16:9': '1536x864',
    '9:16': '864x1536',
    '21:9': '1792x768',
  },
  allowedProviderOptions: ['background', 'moderation', 'output_format', 'output_compression'],
};

function gptImage25Spec(model: string, displayName: string): ProviderModelSpec<OpenAiImageProfile> {
  return {
    capabilities: {
      providerId: 'openai',
      model,
      displayName,
      modes: ['text-to-image'],
      // The API allows 10, but the inline response ceiling and the sync
      // timeout budget are sized for a handful of full-resolution images.
      maxCount: 4,
      supportedSizes: Object.values(GPT_IMAGE_25_PROFILE.aspectRatioSizes),
      supportedAspectRatios: Object.keys(GPT_IMAGE_25_PROFILE.aspectRatioSizes),
      supportsNegativePrompt: false,
      supportsSeed: false,
      supportedQualities: [...GPT_IMAGE_25_QUALITIES],
      protocol: 'sync',
      defaultSize: GPT_IMAGE_25_PROFILE.defaultSize,
    },
    profile: GPT_IMAGE_25_PROFILE,
    imageOutput: { delivery: 'inline', allowedRemoteHosts: [] },
  };
}

const specs = [
  gptImage25Spec('gpt-image-2.5-sunburst', 'GPT Image 2.5 Sunburst'),
  gptImage25Spec('gpt-image-2.5-flare', 'GPT Image 2.5 Flare'),
] satisfies readonly ProviderModelSpec<OpenAiImageProfile>[];

export const openaiModelSpecs = defineProviderModelSpecs(specs);
export const openaiCapabilities = modelCapabilities(openaiModelSpecs);
