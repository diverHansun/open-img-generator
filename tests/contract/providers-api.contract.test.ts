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
    expect(models.filter(m => m.imageInput).map(m => m.imageInput?.maxImages)).toEqual([14, 14, 14, 10, 10]);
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
    'google/gemini-nano-banana-2.1': 14, 'x-ai/grok-imagine-image-2.0': 5,
    'qwen/qwen-image-2.1-pro': 10, 'qwen/qwen-image-2.1-turbo': 10,
    'black-forest-labs/flux-3-image': 10, 'meta/muse-image': 10,
    'microsoft/mai-image-2.6': 5, 'microsoft/mai-image-2.6-flash': 5,
  });
  expect(counts('google')).toEqual({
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
