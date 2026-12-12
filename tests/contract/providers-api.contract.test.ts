import { describe, it, expect, vi } from 'vitest';
import { GET as getProviders } from '../../src/app/api/providers/route';
import { hasCredential } from '../../src/lib/user-config';
import type { ProviderInfo } from '../../src/lib/providers/types';

vi.mock('../../src/lib/user-config', () => ({
  hasCredential: vi.fn(),
}));

describe('GET /api/providers', () => {
  it('returns enabled providers', async () => {
    vi.mocked(hasCredential).mockImplementation(key => key === 'FAL_KEY');
    const body: ProviderInfo[] = await getProviders().json();
    expect(body.map(provider => provider.id)).toEqual(['fal']);
  });

  it('returns input capabilities for Seedream without internal processing limits', async () => {
    vi.mocked(hasCredential).mockImplementation(key => key === 'ARK_API_KEY');
    const body: ProviderInfo[] = await getProviders().json();
    const models = body.find(provider => provider.id === 'doubao')!.models;
    expect(models.filter(m => m.imageInput).map(m => m.imageInput?.maxImages)).toEqual([14, 10, 10, 10]);
    expect(JSON.stringify(body)).not.toContain('imageInputLimits');
  });
});

it('publishes verified image counts and exactly six markup models across the catalog', async () => {
  vi.mocked(hasCredential).mockReturnValue(true);
  const providers: ProviderInfo[] = await getProviders().json();
  const models = providers.flatMap(p => p.models);
  const counts = (provider: string) => Object.fromEntries(models
    .filter(m => m.providerId === provider && m.imageInput)
    .map(m => [m.model, m.imageInput!.maxImages]));
  expect(counts('openai')).toEqual({
    'gpt-image-2.5-sunburst': 16, 'gpt-image-2.5-flare': 16,
    'gpt-image-2.6-sunburst': 16, 'gpt-image-2.6-flare': 16,
  });
  expect(counts('openrouter')).toEqual({
    'openai/gpt-image-2.5-sunburst': 16, 'openai/gpt-image-2.5-flare': 16,
    'openai/gpt-image-2.6-sunburst': 16, 'openai/gpt-image-2.6-flare': 16,
    'google/gemini-nano-banana-3': 14,
    'google/gemini-nano-banana-2.1': 14, 'x-ai/grok-imagine-image-2.0': 5,
    'qwen/qwen-image-2.1-pro': 10, 'qwen/qwen-image-2.1-turbo': 10,
    'black-forest-labs/flux-3-image': 10, 'meta/muse-image': 10,
    'microsoft/mai-image-2.6': 5, 'microsoft/mai-image-2.6-flash': 5,
  });
  expect(counts('google')).toEqual({
    'gemini-nano-banana-3': 14,
    'gemini-nano-banana-2.1': 14, 'gemini-3.1-flash-image': 14, 'gemini-3-pro-image': 14,
  });
  expect(models.find(m => m.providerId === 'google' && m.model === 'gemini-3.1-flash-lite-image')?.modes)
    .toEqual(['text-to-image']);
  expect(models.filter(m => m.imageInput?.regionControl === 'markup')
    .map(m => m.providerId + ':' + m.model).sort()).toEqual([
    'openai:gpt-image-2.5-flare', 'openai:gpt-image-2.5-sunburst',
    'openai:gpt-image-2.6-flare', 'openai:gpt-image-2.6-sunburst',
    'openrouter:openai/gpt-image-2.6-flare', 'openrouter:openai/gpt-image-2.6-sunburst',
  ]);
  expect(JSON.stringify(providers)).not.toContain('imageInputLimits');
});

it('exposes Nano Banana 3, xAI edits and the exact Seedream models without retired IDs', async () => {
  vi.mocked(hasCredential).mockReturnValue(true);
  const providers: ProviderInfo[] = await getProviders().json();
  const byId = Object.fromEntries(providers.map(provider => [provider.id, provider.models]));
  const banana = [
    ['google', 'gemini-nano-banana-3'],
    ['fal', 'google/nano-banana-3'],
    ['zenmux', 'google/gemini-nano-banana-3'],
    ['openrouter', 'google/gemini-nano-banana-3'],
  ];
  for (const [provider, model] of banana) {
    const caps = byId[provider].find(item => item.model === model);
    expect(caps).toMatchObject({
      model, displayName: 'Nano Banana 3', modes: ['text-to-image', 'image-to-image'],
      defaultSize: '1K', supportedSizes: ['1K', '2K', '4K', '8K'], imageInput: { maxImages: 14 },
    });
    expect(caps!.imageInput).not.toHaveProperty('regionControl');
    expect(caps!.supportedAspectRatios).toHaveLength(provider === 'fal' ? 15 : 14);
  }
  expect(byId.xai).toMatchObject([{
    model: 'grok-imagine-image-2.0',
    modes: ['text-to-image', 'image-to-image'],
    imageInput: { maxImages: 5 },
    supportedSizes: ['1k', '1.5k', '2k'],
    supportedAspectRatios: expect.arrayContaining(['5:2']),
  }]);
  expect(byId.doubao.map(m => m.model)).toEqual([
    'doubao-seedream-4-0-20260415', 'doubao-seedream-5-0-pro-260628',
    'doubao-seedream-5-0-flash-260915', 'doubao-seedream-5-5-261028',
    'doubao-seedance-1-5-pro-251215', 'doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128',
  ]);
  for (const m of byId.doubao.filter(m => m.imageInput)) {
    expect(m.supportedSizes).toEqual(m.model.startsWith('doubao-seedream-4')
      ? ['1K', '2K', '4K'] : ['1K', '1.5K', '2K']);
    expect(m.defaultSize).toBe('2K');
    expect(m.supportsSeed).toBe(false);
  }
  expect(byId.fal.map(m => m.model)).not.toContain('fal-ai/gpt-image-1/text-to-image');
  expect(byId.fal.map(m => m.model)).not.toContain('fal-ai/gpt-image-1.5');
  expect(byId.zenmux.map(m => m.model)).not.toContain('openai/gpt-image-1.5');
});
