import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeNormalizedRequest } from '../../../../tests/factories';
import { serializeSafeJobError, toSafeJobError } from '../../job-engine/job-error';
import { GoogleProvider } from './google';

describe('GoogleProvider', () => {
  const originalFetch = global.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  let provider: GoogleProvider;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'gemini-test';
    provider = new GoogleProvider();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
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

  const imageResponse = {
    candidates: [
      {
        content: {
          parts: [
            { text: 'Here is your image' },
            { inlineData: { mimeType: 'image/png', data: 'aW1n' } },
          ],
        },
        finishReason: 'STOP',
      },
    ],
  };

  it('calls generateContent with the API key header and image config', async () => {
    mockJson(200, imageResponse);

    const result = await provider.submit(
      makeNormalizedRequest({ aspectRatio: '21:9', providerOptions: { imageSize: '2K' } }),
      'gemini-nano-banana-2.1',
    );

    expect(result).toMatchObject({
      kind: 'sync',
      images: [{ source: 'inline', url: 'data:image/png;base64,aW1n' }],
    });
    const [url, init] = vi.mocked(global.fetch).mock.calls[0]!;
    expect(String(url)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-2.1:generateContent',
    );
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-test');
    expect(JSON.parse(init!.body as string).generationConfig.imageConfig).toEqual({
      aspectRatio: '21:9',
      imageSize: '2K',
    });
  });

  it('sends raw base64 inlineData parts before text and keeps Lite text-only', async () => {
    mockJson(200, imageResponse);
    const request = makeNormalizedRequest({ prompt: 'edit', inputImages: [
      { bytes: Buffer.from('one'), contentType: 'image/webp', width: 32, height: 16 },
      { bytes: Buffer.from('two'), contentType: 'image/png', width: 16, height: 16 },
    ] });
    expect((await provider.submit(request, 'gemini-3-pro-image')).kind).toBe('sync');
    const [, init] = vi.mocked(global.fetch).mock.calls[0];
    expect(JSON.parse(init!.body as string).contents).toEqual([{ role: 'user', parts: [
      { inlineData: { mimeType: 'image/webp', data: 'b25l' } },
      { inlineData: { mimeType: 'image/png', data: 'dHdv' } },
      { text: 'edit' },
    ] }]);
    expect((await provider.submit(request, 'gemini-3.1-flash-lite-image')).kind).toBe('failed');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('defaults to 1:1 at 1K and ignores sizes the model does not support', async () => {
    mockJson(200, imageResponse);
    await provider.submit(
      makeNormalizedRequest({ providerOptions: { imageSize: '4K' } }),
      'gemini-3.1-flash-lite-image',
    );
    const [, init] = vi.mocked(global.fetch).mock.calls[0]!;
    expect(JSON.parse(init!.body as string).generationConfig.imageConfig).toEqual({
      aspectRatio: '1:1',
      imageSize: '1K',
    });
  });

  it('declares the five current Nano Banana models', () => {
    expect([...provider.capabilities.keys()]).toEqual([
      'gemini-nano-banana-3',
      'gemini-nano-banana-2.1',
      'gemini-3.1-flash-image',
      'gemini-3-pro-image',
      'gemini-3.1-flash-lite-image',
    ]);
    expect(provider.capabilities.get('gemini-3-pro-image')?.supportedAspectRatios)
      .not.toContain('8:1');
  });

  it('reports a safety block as a content-policy failure', async () => {
    mockJson(200, { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } });
    const result = await provider.submit(makeNormalizedRequest(), 'gemini-3-pro-image');
    expect(result).toMatchObject({
      kind: 'failed',
      error: {
        retryable: false,
        diagnostic: {
          providerId: 'google',
          category: 'content_policy',
          providerCode: 'PROHIBITED_CONTENT',
        },
      },
    });
  });

  it('reports an empty, unblocked response as no_result', async () => {
    mockJson(200, { candidates: [{ content: { parts: [{ text: 'no image' }] } }] });
    const result = await provider.submit(makeNormalizedRequest(), 'gemini-3.1-flash-image');
    expect(result).toMatchObject({
      kind: 'failed',
      error: { diagnostic: { providerId: 'google', category: 'no_result' } },
    });
  });

  it('prefers a detailed error reason over the canonical status', async () => {
    mockJson(400, {
      error: {
        code: 400,
        message: 'API key not valid.',
        status: 'INVALID_ARGUMENT',
        details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }],
      },
    });
    const result = await provider.submit(makeNormalizedRequest(), 'gemini-3.1-flash-image');
    expect(result).toMatchObject({
      kind: 'failed',
      error: {
        code: 'AUTH_FAILED',
        message: 'API key not valid.',
        retryable: false,
        diagnostic: {
          providerId: 'google',
          category: 'authentication',
          providerCode: 'API_KEY_INVALID',
        },
      },
    });
  });

  it('keeps HTTP 429 quota exhaustion retryable', async () => {
    mockJson(429, { error: { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } });
    const result = await provider.submit(makeNormalizedRequest(), 'gemini-3.1-flash-image');
    expect(result).toMatchObject({
      kind: 'failed',
      error: { code: 'RATE_LIMITED', retryable: true, diagnostic: { category: 'rate_limited' } },
    });
  });

  it('maps HTTP 402 quota exhaustion to a terminal billing error and retains the upstream code', async () => {
    mockJson(402, { error: { code: 402, message: 'Payment required', status: 'RESOURCE_EXHAUSTED' } });
    const result = await provider.submit(makeNormalizedRequest(), 'gemini-3.1-flash-image');
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;

    const { code, retryable, diagnostic } = result.error;
    const expected = {
      code: 'QUOTA_EXCEEDED',
      retryable: false,
      diagnostic: {
        providerId: 'google',
        category: 'billing_or_access',
        providerCode: 'RESOURCE_EXHAUSTED',
      },
    };
    expect(result.error).toMatchObject(expected);
    expect(toSafeJobError(serializeSafeJobError(code, retryable, 'PROVIDER_ERROR', diagnostic))).toMatchObject(expected);
  });

  it.each([
    [408, 'TIMEOUT', 'request_timeout'],
    [413, 'INVALID_REQUEST', 'input_invalid'],
  ])('maps HTTP %s without changing its disposition', async (status, code, category) => {
    mockJson(status, {});
    const result = await provider.submit(makeNormalizedRequest(), 'gemini-3.1-flash-image');
    expect(result).toMatchObject({
      kind: 'failed',
      error: { code, retryable: false, disposition: 'rejected', diagnostic: { category } },
    });
  });
});
