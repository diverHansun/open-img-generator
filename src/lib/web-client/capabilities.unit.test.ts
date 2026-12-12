import { describe, expect, it } from 'vitest';
import {
  buildSubmitGenerationRequest,
  deriveGenerationControls,
} from './capabilities';
import type { ProviderInfo } from './types';

const providers: ProviderInfo[] = [
  {
    id: 'fal',
    displayName: 'fal.ai',
    models: [
      {
        providerId: 'fal', model: 'fal-ai/flux/schnell', displayName: 'FLUX Schnell',
        modes: ['text-to-image'], maxCount: 4, supportedSizes: ['square_hd'],
        supportedAspectRatios: ['1:1', '16:9'], supportsNegativePrompt: false,
        supportsSeed: true, protocol: 'async', defaultSize: 'square_hd',
      },
    ],
  },
  {
    id: 'zenmux',
    displayName: 'ZenMux',
    models: [
      {
        providerId: 'zenmux', model: 'openai/gpt-image-2', displayName: 'GPT Image 2',
        modes: ['text-to-image'], maxCount: 4, supportedSizes: ['1024x1024'],
        supportedAspectRatios: ['1:1', '3:2'], supportsNegativePrompt: false,
        supportsSeed: false, protocol: 'sync', defaultSize: '1024x1024',
      },
    ],
  },
];

const targets = [
  { provider: 'fal' as const, model: 'fal-ai/flux/schnell' },
  { provider: 'zenmux' as const, model: 'openai/gpt-image-2' },
];

describe('web-client capabilities', () => {
  it('derives only the controls shared by selected models', () => {
    expect(deriveGenerationControls(providers, targets)).toEqual({
      aspectRatios: ['1:1'],
      qualities: [],
      maxCount: 4,
      canSetSeed: false,
      canSetNegativePrompt: false,
      maxImages: 0,
      resolution: null,
    });
  });

  it('limits image-to-image inputs and counts by the strictest selected model', () => {
    const imageProviders: ProviderInfo[] = [
      {
        id: 'openai',
        displayName: 'OpenAI',
        models: [
          {
            providerId: 'openai', model: 'gpt-image-2.6-sunburst', displayName: 'Sunburst',
            modes: ['text-to-image', 'image-to-image'], imageInput: { maxImages: 16, regionControl: 'markup' },
            maxCount: 4, supportedSizes: ['1024x1024'], supportedAspectRatios: ['1:1', '3:2'],
            supportsNegativePrompt: false, supportsSeed: false, protocol: 'sync', defaultSize: '1024x1024',
          },
        ],
      },
      {
        id: 'doubao',
        displayName: 'Doubao',
        models: [
          {
            providerId: 'doubao', model: 'seedream', displayName: 'Seedream',
            modes: ['text-to-image', 'image-to-image'], imageInput: { maxImages: 10, maxCount: 2 },
            maxCount: 4, supportedSizes: ['2k'], supportedAspectRatios: ['1:1'],
            supportsNegativePrompt: false, supportsSeed: true, protocol: 'sync', defaultSize: '2k',
          },
        ],
      },
    ];
    const imageTargets = [
      { provider: 'openai' as const, model: 'gpt-image-2.6-sunburst' },
      { provider: 'doubao' as const, model: 'seedream' },
    ];
    expect(deriveGenerationControls(imageProviders, imageTargets, 'image-to-image')).toMatchObject({
      maxCount: 2,
      maxImages: 10,
    });
    expect(deriveGenerationControls(imageProviders, imageTargets)).toMatchObject({
      maxCount: 4,
      maxImages: 0,
    });
    const inputs = Array.from({ length: 11 }, (_, index) => ({
      number: index + 1, role: 'reference' as const, source: 'uploaded' as const, id: `u${index}`,
    }));
    expect(() => buildSubmitGenerationRequest(
      { prompt: 'p', sessionId: 's', mode: 'image-to-image', targets: imageTargets, inputs },
      imageProviders,
    )).toThrow('Input images exceed');
  });

  it('intersects quality tiers and rejects a tier one target lacks', () => {
    const qualityProviders: ProviderInfo[] = [
      {
        id: 'openai',
        displayName: 'OpenAI',
        models: [
          {
            providerId: 'openai', model: 'gpt-image-2.5-flare', displayName: 'Flare',
            modes: ['text-to-image'], maxCount: 4, supportedSizes: ['1024x1024'],
            supportedAspectRatios: ['1:1'], supportsNegativePrompt: false, supportsSeed: false,
            supportedQualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
            protocol: 'sync', defaultSize: '1024x1024',
          },
        ],
      },
      {
        id: 'xai',
        displayName: 'xAI',
        models: [
          {
            providerId: 'xai', model: 'grok-imagine-image-2.0', displayName: 'Grok',
            modes: ['text-to-image'], maxCount: 4, supportedSizes: ['1k'],
            supportedAspectRatios: ['1:1'], supportsNegativePrompt: false, supportsSeed: false,
            supportedQualities: ['low', 'medium'], protocol: 'sync', defaultSize: '1k',
          },
        ],
      },
    ];
    const qualityTargets = [
      { provider: 'openai' as const, model: 'gpt-image-2.5-flare' },
      { provider: 'xai' as const, model: 'grok-imagine-image-2.0' },
    ];
    expect(deriveGenerationControls(qualityProviders, qualityTargets).qualities)
      .toEqual(['low', 'medium']);
    expect(
      buildSubmitGenerationRequest(
        { prompt: 'A cat', targets: qualityTargets, sessionId: 's', quality: 'medium' },
        qualityProviders,
      ),
    ).toMatchObject({ quality: 'medium' });
    expect(() =>
      buildSubmitGenerationRequest(
        { prompt: 'A cat', targets: qualityTargets, sessionId: 's', quality: 'max' },
        qualityProviders,
      ),
    ).toThrow('Quality is not shared');
  });

  it('builds the public targets request and rejects unsupported shared choices', () => {
    expect(
      buildSubmitGenerationRequest(
        { prompt: 'A cat', targets, sessionId: 'session-1', aspectRatio: '1:1' },
        providers,
      ),
    ).toMatchObject({ targets });

    expect(() =>
      buildSubmitGenerationRequest(
        { prompt: 'A cat', targets, sessionId: 'session-1', aspectRatio: '1:1', seed: 42 },
        providers,
      ),
    ).toThrow('Seed is not supported by every selected target');

    expect(() =>
      buildSubmitGenerationRequest(
        { prompt: 'A cat', targets, sessionId: 'session-1', aspectRatio: '16:9' },
        providers,
      ),
    ).toThrow('not shared');

    expect(
      buildSubmitGenerationRequest(
        { prompt: 'A cat', targets, sessionId: 'session-1', aspectRatio: '1:1', count: 4 },
        providers,
      ),
    ).toMatchObject({ count: 4 });

    expect(() =>
      buildSubmitGenerationRequest(
        { prompt: 'A cat', targets, sessionId: 'session-1', aspectRatio: '1:1', count: 5 },
        providers,
      ),
    ).toThrow('Count exceeds');
  });

  it('does not impose a client-side target count ceiling', () => {
    const repeatedProviders = Array.from({ length: 9 }, (_, index) => ({
      ...providers[0]!,
      models: [{
        ...providers[0]!.models[0]!,
        model: `fal-ai/flux/model-${index}`,
      }],
    }));
    const manyTargets = repeatedProviders.map((provider) => ({
      provider: provider.id,
      model: provider.models[0]!.model,
    }));

    expect(buildSubmitGenerationRequest({
      prompt: 'A cat',
      targets: manyTargets,
      sessionId: 'session-1',
    }, repeatedProviders).targets).toHaveLength(9);
  });
});
