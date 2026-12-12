import {
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';

export type DoubaoImageProfile =
  | Readonly<{
      kind: 'seedream-images';
      defaultSize: string;
      sizesByTier: Readonly<Record<string, Readonly<Record<string, string>>>>;
      maxPixels: number;
      supportsSequential: boolean;
      responseFormat: 'b64_json';
      defaultOutputFormat: 'png' | 'jpeg';
    }>
  | Readonly<{
      kind: 'seedance-video';
      defaultAspectRatio: string;
    }>;

const SEEDREAM_RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'];

// Ark's documented width and height for each resolution tier, in ratio order.
function sizesForRatios(sizes: string[]) {
  return Object.fromEntries(SEEDREAM_RATIOS.map((ratio, index) => [ratio, sizes[index]]));
}

const SEEDREAM_40_PROFILE = {
  kind: 'seedream-images',
  defaultSize: '2K',
  sizesByTier: {
    '1K': sizesForRatios(['1024x1024', '1152x864', '864x1152', '1280x720', '720x1280', '1248x832', '832x1248', '1512x648']),
    '2K': sizesForRatios(['2048x2048', '2304x1728', '1728x2304', '2848x1600', '1600x2848', '2496x1664', '1664x2496', '3136x1344']),
    '4K': sizesForRatios(['4096x4096', '4704x3520', '3520x4704', '5504x3040', '3040x5504', '4992x3328', '3328x4992', '6240x2656']),
  },
  maxPixels: 16_777_216,
  supportsSequential: true,
  responseFormat: 'b64_json',
  defaultOutputFormat: 'jpeg',
} as const;

const SEEDREAM_50_PRO_PROFILE = {
  kind: 'seedream-images',
  defaultSize: '2K',
  sizesByTier: {
    '1K': sizesForRatios(['1024x1024', '1152x864', '864x1152', '1424x800', '800x1424', '1248x832', '832x1248', '1568x672']),
    '1.5K': sizesForRatios(['1536x1536', '1792x1344', '1344x1792', '2048x1152', '1152x2048', '1872x1248', '1248x1872', '2352x1008']),
    '2K': sizesForRatios(['2048x2048', '2368x1776', '1776x2368', '2816x1584', '1584x2816', '2496x1664', '1664x2496', '3136x1344']),
  },
  maxPixels: 4_624_220,
  supportsSequential: false,
  responseFormat: 'b64_json',
  defaultOutputFormat: 'jpeg',
} as const;

// Ark specifies identical regular generation parameters for Pro and Flash.
const SEEDREAM_50_FLASH_PROFILE = { ...SEEDREAM_50_PRO_PROFILE };
const SEEDREAM_55_PROFILE = {
  ...SEEDREAM_50_PRO_PROFILE,
  maxPixels: 8_294_400,
  defaultOutputFormat: 'png',
} as const;

function seedreamSpec(
  model: string,
  displayName: string,
  maxImages: number,
  profile: Extract<DoubaoImageProfile, { kind: 'seedream-images' }>,
): ProviderModelSpec<DoubaoImageProfile> {
  return {
    capabilities: {
      providerId: 'doubao',
      model,
      displayName,
      modes: ['text-to-image', 'image-to-image'],
      // One output plus up to 14 inputs stays within the Ark group limit of 15.
      imageInput: { maxImages },
      // The current job-engine keeps sync generation at count=1.
      maxCount: 1,
      supportedSizes: Object.keys(profile.sizesByTier),
      supportedAspectRatios: SEEDREAM_RATIOS,
      supportsNegativePrompt: false,
      supportsSeed: false,
      protocol: 'sync',
      defaultSize: profile.defaultSize,
    },
    imageInputLimits: {
      encoding: 'data-url',
      formats: ['png', 'jpeg', 'webp'],
      maxBytes: 10 * 1024 * 1024,
      maxTotalBytes: 40 * 1024 * 1024,
      minEdge: 15,
      maxPixels: 36_000_000,
      maxAspectRatio: 16,
    },
    profile,
    imageOutput: { delivery: 'inline', allowedRemoteHosts: [] },
  };
}

function seedanceSpec(
  model: string,
  displayName: string,
): ProviderModelSpec<DoubaoImageProfile> {
  return {
    capabilities: {
      providerId: 'doubao',
      model,
      displayName,
      modes: ['text-to-video'],
      maxCount: 1,
      supportedSizes: ['720p', '1080p'],
      supportedAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
      supportsNegativePrompt: false,
      supportsSeed: false,
      protocol: 'async',
      defaultSize: '720p',
      mediaKind: 'video',
    },
    profile: { kind: 'seedance-video', defaultAspectRatio: '16:9' },
  };
}

const specs = [
  seedreamSpec('doubao-seedream-4-0-20260415', 'Seedream 4.0', 14, SEEDREAM_40_PROFILE),
  seedreamSpec('doubao-seedream-5-0-pro-260628', 'Seedream 5.0 Pro', 10, SEEDREAM_50_PRO_PROFILE),
  seedreamSpec('doubao-seedream-5-0-flash-260915', 'Seedream 5.0 Flash', 10, SEEDREAM_50_FLASH_PROFILE),
  seedreamSpec('doubao-seedream-5-5-261028', 'Seedream 5.5', 10, SEEDREAM_55_PROFILE),
  seedanceSpec('doubao-seedance-1-5-pro-251215', 'Seedance 1.5 Pro'),
  seedanceSpec('doubao-seedance-2-0-260128', 'Seedance 2.0'),
  seedanceSpec('doubao-seedance-2-0-fast-260128', 'Seedance 2.0 Fast'),
] satisfies readonly ProviderModelSpec<DoubaoImageProfile>[];

export const doubaoModelSpecs = defineProviderModelSpecs(specs);
export const doubaoCapabilities = modelCapabilities(doubaoModelSpecs);
