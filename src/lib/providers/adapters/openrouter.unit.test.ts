import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeNormalizedRequest } from '../../../../tests/factories';
import { OpenRouterProvider } from './openrouter';

describe('OpenRouterProvider', () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.OPENROUTER_API_KEY;
  let provider: OpenRouterProvider;

  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'or-test';
    provider = new OpenRouterProvider();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalKey;
    vi.restoreAllMocks();
  });

  function mockJson(status: number, payload: unknown) {
    global.fetch = vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    } as unknown as Response);
  }

  function sentBody(): Record<string, unknown> {
    const [, init] = vi.mocked(global.fetch).mock.calls[0]!;
    return JSON.parse(init!.body as string);
  }

  const ok = { data: [{ b64_json: 'aGk=', media_type: 'image/webp' }] };

  it('lists the curated models', () => {
    expect([...provider.capabilities.keys()]).toEqual([
      'openai/gpt-image-2.6-sunburst',
      'openai/gpt-image-2.6-flare',
      'openai/gpt-image-2.5-sunburst',
      'openai/gpt-image-2.5-flare',
      'google/gemini-nano-banana-3',
      'google/gemini-nano-banana-2.1',
      'x-ai/grok-imagine-image-2.0',
      'qwen/qwen-image-2.1-pro',
      'qwen/qwen-image-2.1-turbo',
      'black-forest-labs/flux-3-image',
      'microsoft/mai-image-2.6',
      'microsoft/mai-image-2.6-flash',
      'meta/muse-image',
    ]);
  });

  it('sends GPT Image quality tiers including max, without resolution', async () => {
    mockJson(200, ok);
    const result = await provider.submit(
      makeNormalizedRequest({ aspectRatio: '3:2', quality: 'max', count: 3 }),
      'openai/gpt-image-2.5-sunburst',
    );
    expect(result).toMatchObject({
      kind: 'sync',
      images: [{ url: 'data:image/webp;base64,aGk=', contentType: 'image/webp' }],
    });
    const [url, init] = vi.mocked(global.fetch).mock.calls[0]!;
    expect(String(url)).toBe('https://openrouter.ai/api/v1/images');
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer or-test');
    expect(sentBody()).toEqual({
      model: 'openai/gpt-image-2.5-sunburst',
      prompt: expect.any(String),
      n: 3,
      aspect_ratio: '3:2',
      quality: 'max',
    });
  });

  it('sends resolution and seed only where the endpoint declares them', async () => {
    mockJson(200, ok);
    await provider.submit(
      makeNormalizedRequest({
        aspectRatio: '16:9',
        seed: 7,
        quality: 'high',
        providerOptions: { resolution: '2K' },
      }),
      'qwen/qwen-image-2.1-turbo',
    );
    expect(sentBody()).toEqual({
      model: 'qwen/qwen-image-2.1-turbo',
      prompt: expect.any(String),
      aspect_ratio: '16:9',
      resolution: '2K',
      seed: 7,
    });
  });

  it('defaults FLUX 3 Image to the 1K tier and never sends a seed', async () => {
    mockJson(200, ok);
    await provider.submit(
      makeNormalizedRequest({ aspectRatio: '7:5', seed: 7, quality: 'high' }),
      'black-forest-labs/flux-3-image',
    );
    expect(provider.capabilities.get('black-forest-labs/flux-3-image')?.defaultSize).toBe('1K');
    expect(sentBody()).toEqual({
      model: 'black-forest-labs/flux-3-image',
      prompt: expect.any(String),
      aspect_ratio: '7:5',
      resolution: '1K',
    });
  });

  it.each(['microsoft/mai-image-2.6', 'microsoft/mai-image-2.6-flash'])(
    'sends only prompt and aspect ratio to %s',
    async (model) => {
      mockJson(200, ok);
      await provider.submit(
        makeNormalizedRequest({
          aspectRatio: '3:2',
          seed: 1,
          quality: 'high',
          providerOptions: { resolution: '2K' },
        }),
        model,
      );
      expect(provider.capabilities.get(model)?.maxCount).toBe(1);
      expect(sentBody()).toEqual({ model, prompt: expect.any(String), aspect_ratio: '3:2' });
    },
  );

  it.each([false, true])('PRV-2/3 posts the exact reference structure (markup: %s)', async withMarkup => {
    mockJson(200, ok);
    const model = withMarkup ? 'openai/gpt-image-2.6-sunburst' : 'meta/muse-image';
    await provider.submit(makeNormalizedRequest({
      prompt: 'edit',
      inputImages: [
        { bytes: Buffer.from('one'), contentType: 'image/webp', width: 32, height: 16 },
        { bytes: Buffer.from('two'), contentType: 'image/png', width: 16, height: 16 },
      ],
      ...(withMarkup && { regionControlData: { kind: 'markup', layer: {
        bytes: Buffer.from('ink'), contentType: 'image/png', width: 32, height: 16,
      } } }),
      providerOptions: { input_references: 'override', images: ['wrong protocol'], markup: 'override' },
    }), model);
    expect(vi.mocked(global.fetch).mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/images');
    expect(sentBody()).toEqual({
      ...(withMarkup && { markup: { type: 'image_url', image_url: { url: 'data:image/png;base64,aW5r' } } }),
      model, prompt: 'edit', input_references: [
        { type: 'image_url', image_url: { url: 'data:image/webp;base64,b25l' } },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,dHdv' } },
      ],
    });
  });

  it('sends only the prompt to Muse Image', async () => {
    mockJson(200, ok);
    await provider.submit(
      makeNormalizedRequest({ aspectRatio: '16:9', quality: 'high', seed: 1 }),
      'meta/muse-image',
    );
    expect(sentBody()).toEqual({ model: 'meta/muse-image', prompt: expect.any(String) });
  });

  it('classifies moderation stops and credit errors', async () => {
    mockJson(403, {
      error: { code: 403, message: 'flagged', metadata: { reasons: ['violence'] } },
    });
    expect(
      await provider.submit(makeNormalizedRequest(), 'meta/muse-image'),
    ).toMatchObject({
      kind: 'failed',
      error: {
        diagnostic: {
          providerId: 'openrouter',
          category: 'content_policy',
          providerCode: 'moderation_flagged',
        },
      },
    });

    mockJson(402, { error: { code: 402, message: 'Insufficient credits' } });
    expect(
      await provider.submit(makeNormalizedRequest(), 'meta/muse-image'),
    ).toMatchObject({
      kind: 'failed',
      error: {
        message: 'Insufficient credits',
        diagnostic: { providerId: 'openrouter', category: 'billing_or_access' },
      },
    });
  });
});
