import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeJobHandle, makeNormalizedRequest } from '../../../../tests/factories';
import { DoubaoProvider } from './doubao';
import { SYNC_IMAGE_GENERATION_TIMEOUT_MS } from '../timeout-policy';

describe('DoubaoProvider', () => {
  let provider: DoubaoProvider;
  const originalFetch = global.fetch;
  const originalEnv = {
    apiKey: process.env.ARK_API_KEY,
    baseUrl: process.env.ARK_BASE_URL,
  };

  beforeEach(() => {
    provider = new DoubaoProvider();
    process.env.ARK_API_KEY = 'ark-test-key';
    delete process.env.ARK_BASE_URL;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
    if (originalEnv.apiKey === undefined) delete process.env.ARK_API_KEY;
    else process.env.ARK_API_KEY = originalEnv.apiKey;
    if (originalEnv.baseUrl === undefined) delete process.env.ARK_BASE_URL;
    else process.env.ARK_BASE_URL = originalEnv.baseUrl;
  });

  function mockFetch(payload: unknown, status = 200) {
    global.fetch = vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? 'OK' : 'Bad Request',
      json: async () => payload,
    } as Response);
  }

  it('submits Seedream and parses image metadata', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
      .mockReturnValue(new AbortController().signal);
    mockFetch({
      model: 'doubao-seedream-4-0-20260415',
      data: [{ url: 'https://cdn.volcengine.com/result.jpg', size: '2048x1536' }],
    });

    const result = await provider.submit(
      makeNormalizedRequest({ aspectRatio: '4:3', seed: 42 }),
      'doubao-seedream-4-0-20260415',
    );

    expect(result.kind).toBe('sync');
    if (result.kind === 'sync') {
      expect(result.images[0]).toMatchObject({
        url: 'https://cdn.volcengine.com/result.jpg',
        width: 2048,
        height: 1536,
        contentType: 'image/jpeg',
      });
    }

    const [url, init] = vi.mocked(global.fetch).mock.calls[0] ?? [];
    expect(url).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations');
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer ark-test-key',
    );
    expect(JSON.parse(init?.body as string)).toMatchObject({
      model: 'doubao-seedream-4-0-20260415',
      prompt: 'A cat wearing a space helmet',
      size: '2304x1728',
      sequential_image_generation: 'disabled',
      response_format: 'b64_json',
    });
    expect(timeout).toHaveBeenCalledWith(SYNC_IMAGE_GENERATION_TIMEOUT_MS);
  });

  it('passes reference images and non-reserved options', async () => {
    mockFetch({ data: [{ b64_json: 'aGVsbG8=', size: '2K' }] });

    await provider.submit(
      makeNormalizedRequest({
        inputImages: [{ bytes: Buffer.from('hello'), contentType: 'image/png', width: 8, height: 4 }],
        providerOptions: { guidance_scale: 6, model: 'ignored' },
      }),
      'doubao-seedream-4-0-20260415',
    );

    const [, init] = vi.mocked(global.fetch).mock.calls[0] ?? [];
    const body = JSON.parse(init?.body as string);
    expect(body.image).toEqual(['data:image/png;base64,aGVsbG8=']);
    expect(body.guidance_scale).toBe(6);
    expect(body.model).toBe('doubao-seedream-4-0-20260415');
  });

  it.each([
    [400, { error: { code: 'InvalidParameter', message: 'invalid prompt' } }, 'INVALID_REQUEST', false],
    [401, { message: 'invalid token' }, 'AUTH_FAILED', false],
    [429, { message: 'quota exceeded' }, 'RATE_LIMITED', true],
    [503, { message: 'service unavailable' }, 'PROVIDER_ERROR', true],
  ])('maps HTTP %s errors', async (status, payload, code, retryable) => {
    mockFetch(payload, status);

    const result = await provider.submit(makeNormalizedRequest(), 'doubao-seedream-4-0-20260415');
    expect(result.kind).toBe('failed');
    if (result.kind === 'failed') {
      expect(result.error.code).toBe(code);
      expect(result.error.retryable).toBe(retryable);
      if (status === 400) {
        expect(result.error.diagnostic).toMatchObject({
          providerId: 'doubao',
          category: 'input_invalid',
          providerCode: 'InvalidParameter',
        });
      }
    }
  });

  it.each([
    ['doubao-seedream-5-5-261028', 'Seedream 5.5'],
    ['doubao-seedream-5-0-pro-260628', 'Seedream 5.0 Pro'],
    ['doubao-seedream-5-0-flash-260915', 'Seedream 5.0 Flash'],
  ])('submits the selected %s model', async (model) => {
    mockFetch({ data: [{ b64_json: 'aGVsbG8=', size: '2K' }] });

    const result = await provider.submit(makeNormalizedRequest({
      seed: 42,
      aspectRatio: '21:9',
      providerOptions: { size: '1.5K', stream: true, seed: 7, sequential_image_generation: 'auto' },
      inputImages: [{ bytes: Buffer.from('hello'), contentType: 'image/png', width: 32, height: 32 }],
    }), model);

    expect(result.kind).toBe('sync');
    const [, init] = vi.mocked(global.fetch).mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({
      model,
      prompt: 'A cat wearing a space helmet',
      size: '2352x1008',
      image: ['data:image/png;base64,aGVsbG8='],
      response_format: 'b64_json',
      watermark: true,
    });
  });

  it('rejects unknown models before sending a request', async () => {
    global.fetch = vi.fn();

    const result = await provider.submit(makeNormalizedRequest(), 'doubao-unknown');

    expect(result).toMatchObject({
      kind: 'failed',
      error: { code: 'INVALID_REQUEST', disposition: 'not_started' },
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('submits Seedance with the documented async content task dialect', async () => {
    mockFetch({ id: 'seedance-task-1' });

    const result = await provider.submit(
      makeNormalizedRequest({ mode: 'text-to-video', aspectRatio: '9:16' }),
      'doubao-seedance-1-5-pro-251215',
    );

    expect(result).toMatchObject({
      kind: 'async',
      handle: { externalId: 'seedance-task-1', providerId: 'doubao' },
    });
    const [url, init] = vi.mocked(global.fetch).mock.calls[0] ?? [];
    expect(url).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks');
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'doubao-seedance-1-5-pro-251215',
      content: [{ type: 'text', text: 'A cat wearing a space helmet --ratio 9:16' }],
    });
  });

  it.each(['SensitiveContentDetected', { code: 'SensitiveContentDetected' }])(
    'classifies Seedance task error %o as a content-policy failure',
    async (error) => {
      mockFetch({ status: 'failed', error });

      const result = await provider.poll(makeJobHandle({
        providerId: 'doubao',
        model: 'doubao-seedance-2-0-fast-260128',
        externalId: 'seedance-task-1',
      }));

      expect(result).toMatchObject({
        status: 'failed',
        error: { diagnostic: { category: 'content_policy', providerCode: 'SensitiveContentDetected' } },
      });
    },
  );

  it.each([
    ['Error', 'connection reset', 'PROVIDER_ERROR', 'provider_unavailable'],
    ['TimeoutError', 'request timed out', 'TIMEOUT', 'request_timeout'],
    ['AbortError', 'request aborted', 'TIMEOUT', 'request_timeout'],
  ])('distinguishes a fetch %s from other polling failures', async (name, message, code, category) => {
    global.fetch = vi.fn().mockRejectedValue(Object.assign(new Error(message), { name }));

    const result = await provider.poll(makeJobHandle({
      providerId: 'doubao',
      model: 'doubao-seedance-2-0-fast-260128',
      externalId: 'seedance-task-1',
    }));

    expect(result).toMatchObject({
      status: 'failed',
      error: { code, retryable: true, disposition: 'unknown', diagnostic: { category } },
    });
  });

  it('polls a succeeded Seedance task into a bounded MP4 reference', async () => {
    mockFetch({
      id: 'seedance-task-1',
      status: 'succeeded',
      content: { video_url: 'https://cdn.volcengine.com/result.mp4' },
    });

    const result = await provider.poll(makeJobHandle({
      providerId: 'doubao',
      model: 'doubao-seedance-2-0-fast-260128',
      externalId: 'seedance-task-1',
    }));

    expect(result).toEqual({
      status: 'completed',
      images: [],
      videos: [{
        url: 'https://cdn.volcengine.com/result.mp4',
        width: null,
        height: null,
        contentType: 'video/mp4',
        index: 0,
        durationSeconds: null,
      }],
    });
  });
});
