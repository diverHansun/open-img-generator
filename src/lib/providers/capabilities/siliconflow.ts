import {
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';

export type SiliconFlowImageProfile = Readonly<{
  kind: 'images-generation';
  defaultSize: string;
  aspectRatioSizes: Readonly<Record<string, string>>;
  supportsBatchSize: boolean;
  allowedSizes?: readonly string[];
}>;

const ASPECT_RATIO_SIZES = {
  '1:1': '1024x1024',
  '3:4': '960x1280',
  '1:2': '720x1440',
  '9:16': '720x1280',
} as const;

const MOSS_IMAGE_SIZES = {
  '1:1': '1024x1024',
  '13:19': '832x1216',
  '19:13': '1216x832',
  '7:9': '896x1152',
  '9:7': '1152x896',
  '4:7': '768x1344',
  '7:4': '1344x768',
  '7:3': '1568x672',
} as const;

const DEFAULT_REMOTE_IMAGE_HOSTS = ['.siliconflow.cn', '.aliyuncs.com'] as const;

function imageSpec(
  model: string,
  displayName: string,
  options: {
    supportsBatchSize: boolean;
    supportsNegativePrompt: boolean;
    allowedAspectRatioSizes?: Readonly<Record<string, string>>;
  },
): ProviderModelSpec<SiliconFlowImageProfile> {
  const allowedSizes = options.allowedAspectRatioSizes && Object.values(options.allowedAspectRatioSizes);
  const aspectRatioSizes = options.allowedAspectRatioSizes ?? ASPECT_RATIO_SIZES;
  return {
    capabilities: {
      providerId: 'siliconflow',
      model,
      displayName,
      modes: ['text-to-image'],
      // Sync generation remains count=1 in the current job-engine MVP contract.
      maxCount: 1,
      supportedSizes: allowedSizes ?? ['1024x1024', '960x1280', '768x1024', '720x1440', '720x1280'],
      supportedAspectRatios: Object.keys(aspectRatioSizes),
      supportsNegativePrompt: options.supportsNegativePrompt,
      supportsSeed: true,
      protocol: 'sync',
      defaultSize: '1024x1024',
    },
    profile: {
      kind: 'images-generation',
      defaultSize: '1024x1024',
      aspectRatioSizes,
      allowedSizes,
      supportsBatchSize: options.supportsBatchSize,
    },
    imageOutput: {
      delivery: 'remote',
      allowedRemoteHosts: DEFAULT_REMOTE_IMAGE_HOSTS,
    },
  };
}

const specs = [
  imageSpec('Tongyi-MAI/Z-Image-Turbo', 'Z-Image Turbo', {
    supportsBatchSize: false,
    supportsNegativePrompt: false,
  }),
  imageSpec('Tongyi-MAI/Z-Image', 'Z-Image', {
    supportsBatchSize: false,
    supportsNegativePrompt: true,
  }),
  imageSpec('OpenMOSS-Team/MOSS-Image', 'MOSS-Image', {
    supportsBatchSize: false,
    supportsNegativePrompt: false,
    allowedAspectRatioSizes: MOSS_IMAGE_SIZES,
  }),
] satisfies readonly ProviderModelSpec<SiliconFlowImageProfile>[];

export const siliconflowModelSpecs = defineProviderModelSpecs(specs);
export const siliconflowCapabilities = modelCapabilities(siliconflowModelSpecs);
