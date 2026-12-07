import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeNormalizedRequest } from '../../../../tests/factories';
import { SYNC_IMAGE_GENERATION_TIMEOUT_MS } from '../timeout-policy';
import { OpenAiProvider } from './openai';

describe('OpenAiProvider', () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  let provider: OpenAiProvider;

  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'sk-test';
    provider = new OpenAiProvider();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    vi.restoreAllMocks();
  });

  function mockJson(status: number, payload: unknown, headers: Record<string, string> = {}) {
    global.fetch = vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ 'content-type': 'application/json', ...headers }),
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    } as unknown as Response);
  }

  function sentRequest(): { url: string; init: RequestInit; body: Record<string, unknown> } {
    const [url, init] = vi.mocked(global.fetch).mock.calls[0]!;
    return { url: String(url), init: init!, body: JSON.parse(init!.body as string) };
  }

  it('declares the GPT Image 2.6 and 2.5 models with every quality tier', () => {
    expect([...provider.capabilities.keys()]).toEqual([
      'gpt-image-2.6-sunburst',
      'gpt-image-2.6-flare',
      'gpt-image-2.5-sunburst',
      'gpt-image-2.5-flare',
    ]);
    for (const model of provider.capabilities.keys()) {
      expect(provider.capabilities.get(model)?.supportedQualities).toEqual([
        'auto', 'low', 'medium', 'high', 'xhigh', 'max',
      ]);
    }
  });

  it('posts to the official endpoint with size, count and quality', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
      .mockReturnValue(new AbortController().signal);
    mockJson(200, { output_format: 'png', data: [{ b64_json: 'aGVsbG8=' }] });

    const result = await provider.submit(
      makeNormalizedRequest({ aspectRatio: '16:9', count: 2, quality: 'xhigh' }),
      'gpt-image-2.5-sunburst',
    );

    expect(result).toMatchObject({
      kind: 'sync',
      images: [{ source: 'inline', url: 'data:image/png;base64,aGVsbG8=' }],
    });
    const { url, init, body } = sentRequest();
    expect(url).toBe('https://api.openai.com/v1/images/generations');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    expect(body).toEqual({
      model: 'gpt-image-2.5-sunburst',
      prompt: expect.any(String),
      n: 2,
      size: '1536x864',
      quality: 'xhigh',
    });
    expect(timeout).toHaveBeenCalledWith(SYNC_IMAGE_GENERATION_TIMEOUT_MS);
  });

  it.each([false, true])('PRV-1/3 posts the exact JSON edits request (markup: %s)', async withMarkup => {
    mockJson(200, { data: [{ b64_json: 'aGk=' }] });
    const model = 'gpt-image-2.6-flare';
    await provider.submit(makeNormalizedRequest({
      prompt: 'edit', aspectRatio: '2:3', quality: 'high', count: 2,
      inputImages: [
        { bytes: Buffer.from('one'), contentType: 'image/jpeg', width: 32, height: 16 },
        { bytes: Buffer.from('two'), contentType: 'image/png', width: 16, height: 16 },
      ],
      ...(withMarkup && { regionControlData: { kind: 'markup', layer: {
        bytes: Buffer.from('ink'), contentType: 'image/png', width: 32, height: 16,
      } } }),
      providerOptions: { complexity: 'low', images: 'override', mask: 'override', markup: 'override', n: 9 },
    }), model);
    const { url, init, body } = sentRequest();
    expect(url).toBe('https://api.openai.com/v1/images/edits');
    expect(init.method).toBe('POST');
    expect(body).toEqual({
      model, prompt: 'edit', n: 2, size: '1024x1536', quality: 'high', complexity: 'low',
      ...(withMarkup && { markup: { image_url: 'data:image/png;base64,aW5r' } }),
      images: [{ image_url: 'data:image/jpeg;base64,b25l' }, { image_url: 'data:image/png;base64,dHdv' }],
    });
  });

  it('omits quality when none was chosen and filters provider options', async () => {
    mockJson(200, { data: [{ b64_json: 'aGk=' }] });

    await provider.submit(
      makeNormalizedRequest({
        providerOptions: { output_format: 'webp', style: 'vivid' },
      }),
      'gpt-image-2.5-flare',
    );

    const { body } = sentRequest();
    expect(body).not.toHaveProperty('quality');
    expect(body).not.toHaveProperty('style');
    expect(body.output_format).toBe('webp');
    expect(body.size).toBe('1024x1024');
  });

  it('passes complexity only to GPT Image 2.6 models', async () => {
    mockJson(200, { data: [{ b64_json: 'aGk=' }] });
    await provider.submit(
      makeNormalizedRequest({ providerOptions: { complexity: 'medium' } }),
      'gpt-image-2.6-flare',
    );
    expect(sentRequest().body.complexity).toBe('medium');

    mockJson(200, { data: [{ b64_json: 'aGk=' }] });
    await provider.submit(
      makeNormalizedRequest({ providerOptions: { complexity: 'medium' } }),
      'gpt-image-2.5-flare',
    );
    expect(sentRequest().body).not.toHaveProperty('complexity');
  });

  it.each(['gif', 'svg'])('drops the unstorable %s output format', async (format) => {
    mockJson(200, { data: [{ b64_json: 'aGk=' }] });
    await provider.submit(
      makeNormalizedRequest({ providerOptions: { output_format: format } }),
      'gpt-image-2.6-sunburst',
    );
    expect(sentRequest().body).not.toHaveProperty('output_format');
  });

  it('fails with no_result when the response has no images', async () => {
    mockJson(200, { data: [] });
    const result = await provider.submit(makeNormalizedRequest(), 'gpt-image-2.5-flare');
    expect(result).toMatchObject({
      kind: 'failed',
      error: { diagnostic: { providerId: 'openai', category: 'no_result' } },
    });
  });

  it.each([
    { code: 'insufficient_quota', type: 'other_error' },
    { type: 'insufficient_quota' },
  ])('classifies HTTP 429 with %o as non-retryable billing exhaustion', async (error) => {
    mockJson(429, { error });
    const result = await provider.submit(makeNormalizedRequest(), 'gpt-image-2.6-sunburst');
    expect(result).toMatchObject({
      kind: 'failed',
      error: {
        code: 'QUOTA_EXCEEDED',
        retryable: false,
        diagnostic: { category: 'billing_or_access', providerCode: 'insufficient_quota' },
      },
    });
  });

  it('classifies documented error codes and keeps the request id', async () => {
    mockJson(
      400,
      { error: { message: 'blocked', code: 'moderation_blocked', type: 'image_generation_user_error' } },
      { 'x-request-id': 'req_123' },
    );
    const result = await provider.submit(makeNormalizedRequest(), 'gpt-image-2.5-sunburst');
    expect(result).toMatchObject({
      kind: 'failed',
      error: {
        code: 'INVALID_REQUEST',
        message: 'blocked',
        diagnostic: {
          providerId: 'openai',
          category: 'content_policy',
          providerCode: 'moderation_blocked',
          providerRequestId: 'req_123',
        },
      },
    });
  });

  it('rejects unknown models before any request', async () => {
    global.fetch = vi.fn();
    const result = await provider.submit(makeNormalizedRequest(), 'dall-e-3');
    expect(result.kind).toBe('failed');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
