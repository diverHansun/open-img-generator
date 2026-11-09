import type { ProviderCapabilities } from '../types';
import {
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';

type QwenSizeProfile = Readonly<{
  path: readonly string[];
  defaultSize: string;
  aspectRatioSizes: Readonly<Record<string, string>>;
}>;

export type QwenImageProfile =
  | (QwenSizeProfile & Readonly<{ kind: 'multimodal-sync' }>)
  | (QwenSizeProfile & Readonly<{ kind: 'wan-multimodal-sync' }>)
  | (QwenSizeProfile & Readonly<{ kind: 'multimodal-async' }>)
  | (QwenSizeProfile & Readonly<{ kind: 'z-image-sync' }>);

const SQUARE_1K_RATIO_SIZES = {
  '1:1': '1024*1024',
  '3:2': '1152*768',
  '2:3': '768*1152',
  '4:3': '1280*960',
  '3:4': '960*1280',
  '16:9': '1280*720',
  '9:16': '720*1280',
} as const;

const QWEN_MULTIMODAL_SYNC_PROFILE = {
  kind: 'multimodal-sync',
  path: ['services', 'aigc', 'multimodal-generation', 'generation'],
  defaultSize: '1024*1024',
  aspectRatioSizes: SQUARE_1K_RATIO_SIZES,
} satisfies QwenImageProfile;

const WAN_MULTIMODAL_SYNC_PROFILE = {
  kind: 'wan-multimodal-sync',
  path: ['services', 'aigc', 'multimodal-generation', 'generation'],
  defaultSize: '1024*1024',
  aspectRatioSizes: SQUARE_1K_RATIO_SIZES,
} satisfies QwenImageProfile;

const WAN_MULTIMODAL_ASYNC_PROFILE = {
  kind: 'multimodal-async',
  path: ['services', 'aigc', 'image-generation', 'generation'],
  defaultSize: '1024*1024',
  aspectRatioSizes: SQUARE_1K_RATIO_SIZES,
} satisfies QwenImageProfile;

// Z-Image recommends 1024*1024-pixel framings and always returns one image.
const Z_IMAGE_RATIO_SIZES = {
  '1:1': '1024*1024',
  '3:2': '1248*832',
  '2:3': '832*1248',
  '4:3': '1152*864',
  '3:4': '864*1152',
  '16:9': '1280*720',
  '9:16': '720*1280',
} as const;

const Z_IMAGE_SYNC_PROFILE = {
  kind: 'z-image-sync',
  path: ['services', 'aigc', 'multimodal-generation', 'generation'],
  defaultSize: '1024*1024',
  aspectRatioSizes: Z_IMAGE_RATIO_SIZES,
} satisfies QwenImageProfile;

// DashScope signs result URLs for 24 hours; after that the object is gone.
const QWEN_IMAGE_OUTPUT = {
  delivery: 'remote',
  allowedRemoteHosts: ['.aliyuncs.com'],
  remoteTtlMs: 24 * 60 * 60 * 1000,
} as const;

const specs = [
  {
    capabilities: {
      providerId: 'qwen',
      model: 'qwen-image-3.0-pro',
      displayName: 'Qwen Image 3.0 Pro',
      modes: ['text-to-image'],
      maxCount: 6,
      supportedSizes: Object.values(SQUARE_1K_RATIO_SIZES),
      supportedAspectRatios: Object.keys(SQUARE_1K_RATIO_SIZES),
      supportsNegativePrompt: true,
      supportsSeed: true,
      protocol: 'sync',
      defaultSize: '1024*1024',
    } satisfies ProviderCapabilities,
    profile: QWEN_MULTIMODAL_SYNC_PROFILE,
    imageOutput: QWEN_IMAGE_OUTPUT,
  },
  {
    capabilities: {
      providerId: 'qwen',
      model: 'qwen-image-3.0',
      displayName: 'Qwen Image 3.0',
      modes: ['text-to-image'],
      maxCount: 6,
      supportedSizes: Object.values(SQUARE_1K_RATIO_SIZES),
      supportedAspectRatios: Object.keys(SQUARE_1K_RATIO_SIZES),
      supportsNegativePrompt: true,
      supportsSeed: true,
      protocol: 'sync',
      defaultSize: '1024*1024',
    } satisfies ProviderCapabilities,
    profile: QWEN_MULTIMODAL_SYNC_PROFILE,
    imageOutput: QWEN_IMAGE_OUTPUT,
  },
  {
    capabilities: {
      providerId: 'qwen',
      model: 'qwen-image-2.0-pro-2026-06-22',
      displayName: 'Qwen Image 2.0 Pro (2026-06-22)',
      modes: ['text-to-image'],
      maxCount: 6,
      supportedSizes: Object.values(SQUARE_1K_RATIO_SIZES),
      supportedAspectRatios: Object.keys(SQUARE_1K_RATIO_SIZES),
      supportsNegativePrompt: true,
      supportsSeed: true,
      protocol: 'sync',
      defaultSize: '1024*1024',
    } satisfies ProviderCapabilities,
    profile: QWEN_MULTIMODAL_SYNC_PROFILE,
    imageOutput: QWEN_IMAGE_OUTPUT,
  },
  {
    capabilities: {
      providerId: 'qwen',
      model: 'qwen-image-2.0-pro',
      displayName: 'Qwen Image 2.0 Pro',
      modes: ['text-to-image'],
      maxCount: 6,
      supportedSizes: Object.values(SQUARE_1K_RATIO_SIZES),
      supportedAspectRatios: Object.keys(SQUARE_1K_RATIO_SIZES),
      supportsNegativePrompt: true,
      supportsSeed: true,
      protocol: 'sync',
      defaultSize: '1024*1024',
    } satisfies ProviderCapabilities,
    profile: QWEN_MULTIMODAL_SYNC_PROFILE,
    imageOutput: QWEN_IMAGE_OUTPUT,
  },
  {
    capabilities: {
      providerId: 'qwen',
      model: 'qwen-image-2.0',
      displayName: 'Qwen Image 2.0',
      modes: ['text-to-image'],
      maxCount: 6,
      supportedSizes: Object.values(SQUARE_1K_RATIO_SIZES),
      supportedAspectRatios: Object.keys(SQUARE_1K_RATIO_SIZES),
      supportsNegativePrompt: true,
      supportsSeed: true,
      protocol: 'sync',
      defaultSize: '1024*1024',
    } satisfies ProviderCapabilities,
    profile: QWEN_MULTIMODAL_SYNC_PROFILE,
    imageOutput: QWEN_IMAGE_OUTPUT,
  },
  {
    capabilities: {
      providerId: 'qwen',
      model: 'z-image-turbo',
      displayName: 'Z-Image Turbo',
      modes: ['text-to-image'],
      maxCount: 1,
      supportedSizes: Object.values(Z_IMAGE_RATIO_SIZES),
      supportedAspectRatios: Object.keys(Z_IMAGE_RATIO_SIZES),
      supportsNegativePrompt: false,
      supportsSeed: true,
      protocol: 'sync',
      defaultSize: '1024*1024',
    } satisfies ProviderCapabilities,
    profile: Z_IMAGE_SYNC_PROFILE,
    imageOutput: QWEN_IMAGE_OUTPUT,
  },
  {
    capabilities: {
      providerId: 'qwen',
      model: 'wan2.7-image',
      displayName: 'Wan 2.7 Image',
      modes: ['text-to-image'],
      maxCount: 4,
      supportedSizes: Object.values(SQUARE_1K_RATIO_SIZES),
      supportedAspectRatios: Object.keys(SQUARE_1K_RATIO_SIZES),
      supportsNegativePrompt: false,
      supportsSeed: true,
      protocol: 'sync',
      defaultSize: '1024*1024',
    } satisfies ProviderCapabilities,
    profile: WAN_MULTIMODAL_SYNC_PROFILE,
    imageOutput: QWEN_IMAGE_OUTPUT,
  },
  {
    capabilities: {
      providerId: 'qwen',
      model: 'wan2.7-image-pro',
      displayName: 'Wan 2.7 Image Pro',
      modes: ['text-to-image'],
      maxCount: 4,
      supportedSizes: Object.values(SQUARE_1K_RATIO_SIZES),
      supportedAspectRatios: Object.keys(SQUARE_1K_RATIO_SIZES),
      supportsNegativePrompt: false,
      supportsSeed: true,
      protocol: 'async',
      defaultSize: '1024*1024',
    } satisfies ProviderCapabilities,
    profile: WAN_MULTIMODAL_ASYNC_PROFILE,
    imageOutput: QWEN_IMAGE_OUTPUT,
  },
] satisfies readonly ProviderModelSpec<QwenImageProfile>[];

export const qwenModelSpecs = defineProviderModelSpecs<QwenImageProfile>(specs);
export const qwenCapabilities = modelCapabilities(qwenModelSpecs);
