import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeNormalizedRequest } from '../../../../tests/factories';
import { XaiProvider } from './xai';

describe('XaiProvider', () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.XAI_API_KEY;
  let provider: XaiProvider;

  beforeEach(() => {
    process.env.XAI_API_KEY = 'xai-test';
    provider = new XaiProvider();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = originalKey;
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

  it('always requests Base64 output and uses the per-item MIME type', async () => {
    mockJson(200, { data: [{ b64_json: 'aGk=', mime_type: 'image/jpeg' }] });

    const result = await provider.submit(
      makeNormalizedRequest({ aspectRatio: '16:9', quality: 'medium', count: 2 }),
      'grok-imagine-image-2.0',
    );

    expect(result).toMatchObject({
      kind: 'sync',
      images: [{ url: 'data:image/jpeg;base64,aGk=', contentType: 'image/jpeg' }],
    });
    const [url, init] = vi.mocked(global.fetch).mock.calls[0]!;
    expect(String(url)).toBe('https://api.x.ai/v1/images/generations');
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer xai-test');
    expect(sentBody()).toEqual({
      model: 'grok-imagine-image-2.0',
      prompt: expect.any(String),
      n: 2,
      response_format: 'b64_json',
      resolution: '1k',
      aspect_ratio: '16:9',
      quality: 'medium',
    });
  });

  it('leaves aspect ratio and quality to the server when unset', async () => {
    mockJson(200, { data: [{ b64_json: 'aGk=' }] });
    await provider.submit(makeNormalizedRequest(), 'grok-imagine-image-2.0');
    const body = sentBody();
    expect(body).not.toHaveProperty('aspect_ratio');
    expect(body).not.toHaveProperty('quality');
  });

  it('accepts only documented resolutions from provider options', async () => {
    mockJson(200, { data: [{ b64_json: 'aGk=' }] });
    await provider.submit(
      makeNormalizedRequest({ providerOptions: { resolution: '2k' } }),
      'grok-imagine-image-2.0',
    );
    expect(sentBody().resolution).toBe('2k');

    mockJson(200, { data: [{ b64_json: 'aGk=' }] });
    await provider.submit(
      makeNormalizedRequest({ providerOptions: { resolution: '8k' } }),
      'grok-imagine-image-2.0',
    );
    expect(sentBody().resolution).toBe('1k');
  });

  it('reads the flat xAI error envelope and its gRPC-style code', async () => {
    mockJson(401, { code: 'unauthenticated:no-credentials', error: 'No credentials presented.' });
    expect(
      await provider.submit(makeNormalizedRequest(), 'grok-imagine-image-2.0'),
    ).toMatchObject({
      kind: 'failed',
      error: {
        message: 'No credentials presented.',
        diagnostic: {
          providerId: 'xai',
          category: 'authentication',
          providerCode: 'unauthenticated:no-credentials',
        },
      },
    });
  });

  it('maps HTTP failures by status', async () => {
    mockJson(429, { error: 'Too many requests' });
    const result = await provider.submit(makeNormalizedRequest(), 'grok-imagine-image-2.0');
    expect(result).toMatchObject({
      kind: 'failed',
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests',
        diagnostic: { providerId: 'xai', category: 'rate_limited' },
      },
    });
  });
});
