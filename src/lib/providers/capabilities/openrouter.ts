import type { ProviderCapabilities } from '../types';
import {
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';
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
  aspectRatios: readonly string[];
  qualities?: readonly string[];
  resolutions?: readonly string[];
  seed?: boolean;
  allowedProviderOptions?: readonly string[];
};

function openRouterSpec(input: SpecInput): ProviderModelSpec<OpenRouterImageProfile> {
  const capabilities: ProviderCapabilities = {
    providerId: 'openrouter',
    model: input.model,
    displayName: input.displayName,
    modes: ['text-to-image'],
    maxCount: input.maxCount,
    supportedSizes: input.resolutions ? [...input.resolutions] : [],
    supportedAspectRatios: [...input.aspectRatios],
    supportsNegativePrompt: false,
    supportsSeed: input.seed ?? false,
    protocol: 'sync',
    defaultSize: input.resolutions?.[0] ?? '',
  };
  if (input.qualities) capabilities.supportedQualities = [...input.qualities];
  return {
    capabilities,
    profile: {
      sendAspectRatio: input.aspectRatios.length > 0,
      resolutions: input.resolutions,
      defaultResolution: input.resolutions?.[0],
      sendQuality: input.qualities !== undefined,
      sendSeed: input.seed ?? false,
      allowedProviderOptions: input.allowedProviderOptions ?? [],
    },
    imageOutput: { delivery: 'inline', allowedRemoteHosts: [] },
  };
}

const GPT_IMAGE_ASPECT_RATIOS = ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9'];
const QWEN_ASPECT_RATIOS = [
  '1:1', '1:2', '1:4', '2:1', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '9:16', '16:9',
];

// Snapshot of /api/v1/images/models/{model}/endpoints on 2026-10-25 (GPT
// Image 2.6 added 2026-11-09); see
// model-interface-docs/openrouter/images-api.md.
const specs = [
  openRouterSpec({
    model: 'openai/gpt-image-2.6-sunburst',
    displayName: 'GPT Image 2.6 Sunburst',
    maxCount: 4,
    aspectRatios: GPT_IMAGE_ASPECT_RATIOS,
    qualities: GPT_IMAGE_QUALITIES,
    allowedProviderOptions: ['background', 'output_format', 'output_compression'],
  }),
  openRouterSpec({
    model: 'openai/gpt-image-2.6-flare',
    displayName: 'GPT Image 2.6 Flare',
    maxCount: 4,
    aspectRatios: GPT_IMAGE_ASPECT_RATIOS,
    qualities: GPT_IMAGE_QUALITIES,
    allowedProviderOptions: ['background', 'output_format', 'output_compression'],
  }),
  openRouterSpec({
    model: 'openai/gpt-image-2.5-sunburst',
    displayName: 'GPT Image 2.5 Sunburst',
    maxCount: 4,
    aspectRatios: GPT_IMAGE_ASPECT_RATIOS,
    qualities: GPT_IMAGE_QUALITIES,
    allowedProviderOptions: ['background', 'output_format', 'output_compression'],
  }),
  openRouterSpec({
    model: 'openai/gpt-image-2.5-flare',
    displayName: 'GPT Image 2.5 Flare',
    maxCount: 4,
    aspectRatios: GPT_IMAGE_ASPECT_RATIOS,
    qualities: GPT_IMAGE_QUALITIES,
    allowedProviderOptions: ['background', 'output_format', 'output_compression'],
  }),
  openRouterSpec({
    model: 'google/gemini-nano-banana-2.1',
    displayName: 'Nano Banana 2.1',
    maxCount: 1,
    aspectRatios: [
      '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9',
    ],
    resolutions: ['1K', '2K', '4K'],
  }),
  openRouterSpec({
    model: 'x-ai/grok-imagine-image-2.0',
    displayName: 'Grok Imagine Image 2.0',
    maxCount: 1,
    aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '2:1', '1:2'],
    qualities: ['low', 'medium'],
    resolutions: ['1K', '2K'],
  }),
  openRouterSpec({
    model: 'qwen/qwen-image-2.1-pro',
    displayName: 'Qwen Image 2.1 Pro',
    maxCount: 4,
    aspectRatios: QWEN_ASPECT_RATIOS,
    resolutions: ['1K', '2K'],
    seed: true,
  }),
  openRouterSpec({
    model: 'qwen/qwen-image-2.1-turbo',
    displayName: 'Qwen Image 2.1 Turbo',
    maxCount: 4,
    aspectRatios: QWEN_ASPECT_RATIOS,
    resolutions: ['1K', '2K'],
    seed: true,
  }),
  // The endpoint declares no supported parameters yet, so only the prompt
  // is sent and the model chooses its own framing.
  openRouterSpec({
    model: 'meta/muse-image',
    displayName: 'Muse Image',
    maxCount: 1,
    aspectRatios: [],
  }),
] satisfies readonly ProviderModelSpec<OpenRouterImageProfile>[];

export const openrouterModelSpecs = defineProviderModelSpecs(specs);
export const openrouterCapabilities = modelCapabilities(openrouterModelSpecs);
