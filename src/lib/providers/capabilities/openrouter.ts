import { MAX_8K_IMAGE_BYTES } from '../../media-output/size-limits';
import type { ImageInputCapability, ImageInputLimits, ProviderCapabilities } from '../types';
import {
  DATA_URL_INPUT_LIMITS,
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';
import {
  EXTENDED_GEMINI_ASPECT_RATIOS, NANO_BANANA_3_MAX_IMAGES, NANO_BANANA_3_SIZES,
} from './google';
import { GPT_IMAGE_QUALITIES } from './openai';

/**
 * Which normalized OpenRouter Image API fields a model's endpoint declares in
 * `supported_parameters`. Undeclared fields are never sent, so routing to a
 * different upstream cannot silently reinterpret them.
 */
export type OpenRouterImageProfile = Readonly<{
  sendAspectRatio: boolean;
  resolutions?: readonly string[];
  defaultResolution?: string;
  sendQuality: boolean;
  sendSeed: boolean;
  allowedProviderOptions: readonly string[];
}>;

type SpecInput = {
  model: string;
  displayName: string;
  maxCount: number;
  imageInput: ImageInputCapability;
  imageInputLimits?: ImageInputLimits;
  aspectRatios: readonly string[];
  qualities?: readonly string[];
  resolutions?: readonly string[];
  /** Defaults to the first resolution. */
  defaultResolution?: string;
  seed?: boolean;
  allowedProviderOptions?: readonly string[];
};

function openRouterSpec(input: SpecInput): ProviderModelSpec<OpenRouterImageProfile> {
  const defaultResolution = input.defaultResolution ?? input.resolutions?.[0];
  const capabilities: ProviderCapabilities = {
    providerId: 'openrouter',
    model: input.model,
    displayName: input.displayName,
    modes: ['text-to-image', 'image-to-image'],
    imageInput: input.imageInput,
    maxCount: input.maxCount,
    supportedSizes: input.resolutions ? [...input.resolutions] : [],
    supportedAspectRatios: [...input.aspectRatios],
    supportsNegativePrompt: false,
    supportsSeed: input.seed ?? false,
    protocol: 'sync',
    defaultSize: defaultResolution ?? '',
  };
  if (input.qualities) capabilities.supportedQualities = [...input.qualities];
  return {
    capabilities,
    profile: {
      sendAspectRatio: input.aspectRatios.length > 0,
      resolutions: input.resolutions,
      defaultResolution,
      sendQuality: input.qualities !== undefined,
      sendSeed: input.seed ?? false,
      allowedProviderOptions: input.allowedProviderOptions ?? [],
    },
    imageInputLimits: input.imageInputLimits ?? DATA_URL_INPUT_LIMITS,
    imageOutput: {
      delivery: 'inline',
      allowedRemoteHosts: [],
      ...(input.resolutions?.includes('8K') ? { maxBytes: MAX_8K_IMAGE_BYTES } : {}),
    },
  };
}

const GPT_IMAGE_ASPECT_RATIOS = ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9'];
const MAI_IMAGE_ASPECT_RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'];
const FLUX_3_ASPECT_RATIOS = [
  '21:9', '2:1', '16:9', '3:2', '7:5', '4:3', '5:4', '1:1', '4:5', '3:4', '5:7', '2:3', '9:16', '1:2', '9:21',
];
const QWEN_ASPECT_RATIOS = [
  '1:1', '1:2', '1:4', '2:1', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '9:16', '16:9',
];

// Snapshot of /api/v1/images/models/{model}/endpoints on 2026-10-25 (GPT
// Image 2.6, FLUX 3 Image and MAI-Image 2.6 added 2026-11-09); see
// model-interface-docs/openrouter/images-api.md.
const specs = [
  openRouterSpec({
    model: 'openai/gpt-image-2.6-sunburst',
    imageInput: { maxImages: 16, regionControl: 'markup' },
    displayName: 'GPT Image 2.6 Sunburst',
    maxCount: 4,
    aspectRatios: GPT_IMAGE_ASPECT_RATIOS,
    qualities: GPT_IMAGE_QUALITIES,
    allowedProviderOptions: ['background', 'output_format', 'output_compression'],
  }),
  openRouterSpec({
    model: 'openai/gpt-image-2.6-flare',
    imageInput: { maxImages: 16, regionControl: 'markup' },
    displayName: 'GPT Image 2.6 Flare',
    maxCount: 4,
    aspectRatios: GPT_IMAGE_ASPECT_RATIOS,
    qualities: GPT_IMAGE_QUALITIES,
    allowedProviderOptions: ['background', 'output_format', 'output_compression'],
  }),
  openRouterSpec({
    model: 'openai/gpt-image-2.5-sunburst',
    imageInput: { maxImages: 16 },
    displayName: 'GPT Image 2.5 Sunburst',
    maxCount: 4,
    aspectRatios: GPT_IMAGE_ASPECT_RATIOS,
    qualities: GPT_IMAGE_QUALITIES,
    allowedProviderOptions: ['background', 'output_format', 'output_compression'],
  }),
  openRouterSpec({
    model: 'openai/gpt-image-2.5-flare',
    imageInput: { maxImages: 16 },
    displayName: 'GPT Image 2.5 Flare',
    maxCount: 4,
    aspectRatios: GPT_IMAGE_ASPECT_RATIOS,
    qualities: GPT_IMAGE_QUALITIES,
    allowedProviderOptions: ['background', 'output_format', 'output_compression'],
  }),
  openRouterSpec({
    model: 'google/gemini-nano-banana-3',
    imageInput: { maxImages: NANO_BANANA_3_MAX_IMAGES },
    displayName: 'Nano Banana 3',
    maxCount: 1,
    aspectRatios: EXTENDED_GEMINI_ASPECT_RATIOS,
    resolutions: NANO_BANANA_3_SIZES,
  }),
  openRouterSpec({
    model: 'google/gemini-nano-banana-2.1',
    imageInput: { maxImages: 14 },
    displayName: 'Nano Banana 2.1',
    maxCount: 1,
    aspectRatios: [
      '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9',
    ],
    resolutions: ['1K', '2K', '4K'],
  }),
  openRouterSpec({
    model: 'x-ai/grok-imagine-image-2.0',
    imageInput: { maxImages: 5 },
    displayName: 'Grok Imagine Image 2.0',
    maxCount: 1,
    aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '2:1', '1:2'],
    qualities: ['low', 'medium'],
    resolutions: ['1K', '2K'],
  }),
  openRouterSpec({
    model: 'qwen/qwen-image-2.1-pro',
    imageInput: { maxImages: 10 },
    displayName: 'Qwen Image 2.1 Pro',
    maxCount: 4,
    aspectRatios: QWEN_ASPECT_RATIOS,
    resolutions: ['1K', '2K'],
    seed: true,
  }),
  openRouterSpec({
    model: 'qwen/qwen-image-2.1-turbo',
    imageInput: { maxImages: 10 },
    displayName: 'Qwen Image 2.1 Turbo',
    maxCount: 4,
    aspectRatios: QWEN_ASPECT_RATIOS,
    resolutions: ['1K', '2K'],
    seed: true,
  }),
  openRouterSpec({
    model: 'black-forest-labs/flux-3-image',
    imageInput: { maxImages: 10 },
    imageInputLimits: { ...DATA_URL_INPUT_LIMITS, minEdge: 256, maxPixels: 16_777_216 },
    displayName: 'FLUX 3 Image',
    maxCount: 1,
    aspectRatios: FLUX_3_ASPECT_RATIOS,
    resolutions: ['768', '1K', '1.5K', '2K', '4K'],
    defaultResolution: '1K',
  }),
  // Microsoft AI's MAI-Image 2.6 family (2026-09): aspect ratio only, one
  // image per request; Flash is the lower-latency, lower-cost tier.
  openRouterSpec({
    model: 'microsoft/mai-image-2.6',
    imageInput: { maxImages: 5 },
    displayName: 'MAI-Image 2.6',
    maxCount: 1,
    aspectRatios: MAI_IMAGE_ASPECT_RATIOS,
  }),
  openRouterSpec({
    model: 'microsoft/mai-image-2.6-flash',
    imageInput: { maxImages: 5 },
    displayName: 'MAI-Image 2.6 Flash',
    maxCount: 1,
    aspectRatios: MAI_IMAGE_ASPECT_RATIOS,
  }),
  // The endpoint declares no supported parameters yet, so only the prompt
  // and optional image references are sent; the model chooses its own framing.
  openRouterSpec({
    model: 'meta/muse-image',
    imageInput: { maxImages: 10 },
    displayName: 'Muse Image',
    maxCount: 1,
    aspectRatios: [],
  }),
] satisfies readonly ProviderModelSpec<OpenRouterImageProfile>[];

export const openrouterModelSpecs = defineProviderModelSpecs(specs);
export const openrouterCapabilities = modelCapabilities(openrouterModelSpecs);
