import {
  defineProviderModelSpecs,
  modelCapabilities,
  type ProviderModelSpec,
} from '../model-spec';

export type XaiImageProfile = Readonly<{
  /** Lowercase `k` tiers, unlike Gemini's uppercase `K`. */
  resolutions: readonly string[];
  defaultResolution: string;
}>;

const GROK_IMAGINE_PROFILE: XaiImageProfile = {
  resolutions: ['1k', '2k'],
  defaultResolution: '1k',
};

const specs = [
  {
    capabilities: {
      providerId: 'xai',
      model: 'grok-imagine-image-2.0',
      displayName: 'Grok Imagine Image 2.0',
      modes: ['text-to-image'],
      maxCount: 4,
      supportedSizes: [...GROK_IMAGINE_PROFILE.resolutions],
      supportedAspectRatios: [
        '1:1',
        '16:9',
        '9:16',
        '4:3',
        '3:4',
        '3:2',
        '2:3',
        '2:1',
        '1:2',
        '21:9',
      ],
      supportsNegativePrompt: false,
      supportsSeed: false,
      // `auto` is the server default; omitting quality keeps it.
      supportedQualities: ['low', 'medium'],
      protocol: 'sync',
      defaultSize: GROK_IMAGINE_PROFILE.defaultResolution,
    },
    profile: GROK_IMAGINE_PROFILE,
    // Requests always ask for b64_json, so no temporary xAI URL is trusted.
    imageOutput: { delivery: 'inline', allowedRemoteHosts: [] },
  },
] satisfies readonly ProviderModelSpec<XaiImageProfile>[];

export const xaiModelSpecs = defineProviderModelSpecs(specs);
export const xaiCapabilities = modelCapabilities(xaiModelSpecs);
