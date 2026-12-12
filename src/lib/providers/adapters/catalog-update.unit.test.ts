import { afterEach, expect, it, vi } from 'vitest';
import { makeNormalizedRequest } from '../../../../tests/factories';
import { FalProvider } from './fal';
import { GoogleProvider } from './google';
import { OpenRouterProvider } from './openrouter';
import { SiliconFlowProvider } from './siliconflow';
import { XaiProvider } from './xai';
import { ZenmuxProvider } from './zenmux';
import { DoubaoProvider } from './doubao';

afterEach(() => vi.unstubAllGlobals());

const inputs = Array.from({ length: 14 }, (_, index) => ({
  bytes: Buffer.from(`image-${index}`), contentType: 'image/png' as const, width: 64, height: 64,
}));
const dataUrls = inputs.map(input => `data:image/png;base64,${input.bytes.toString('base64')}`);
const geminiResponse = {
  candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/webp', data: 'AA==' } }] } }],
};
const imageResponse = { data: [{ b64_json: 'AA==', mime_type: 'image/jpeg' }] };

function mockFetch(payload: unknown) {
  const mock = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(payload));
  vi.stubGlobal('fetch', mock);
  return mock;
}

it.each([
  [new GoogleProvider(), 'gemini-nano-banana-3',
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent'],
  [new ZenmuxProvider(), 'google/gemini-nano-banana-3',
    'https://zenmux.ai/api/vertex-ai/v1/publishers/google/models/gemini-nano-banana-3:generateContent'],
] as const)('$0 sends ordered inputs through generateContent, with 1K and 8K', async (provider, model, endpoint) => {
  const fetch = mockFetch(geminiResponse);
  const prompt = 'Generate or edit the image';
  for (const editing of [false, true]) {
    const result = await provider.submit(makeNormalizedRequest({
      prompt,
      mode: editing ? 'image-to-image' : 'text-to-image',
      inputImages: editing ? inputs : undefined,
      aspectRatio: '8:1',
      providerOptions: editing ? { imageSize: '8K' } : undefined,
      regionControlData: { kind: 'markup', layer: inputs[0] },
    }), model);
    expect(result).toMatchObject({ kind: 'sync', images: [{ contentType: 'image/webp' }] });
    const [url, init] = fetch.mock.lastCall!;
    expect(url).toBe(endpoint);
    expect(JSON.parse(String(init?.body))).toEqual({
      contents: [{ role: 'user', parts: [
        ...(editing ? inputs.map(input => ({
          inlineData: { mimeType: 'image/png', data: input.bytes.toString('base64') },
        })) : []),
        { text: prompt },
      ] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { imageSize: editing ? '8K' : '1K', aspectRatio: '8:1' },
      },
    });
  }
});

it.each([false, true])('uses OpenRouter Images with Nano Banana 3 (editing=%s)', async editing => {
  const fetch = mockFetch(imageResponse);
  const result = await new OpenRouterProvider().submit(makeNormalizedRequest({
    mode: editing ? 'image-to-image' : 'text-to-image',
    inputImages: editing ? inputs : undefined,
    aspectRatio: '1:8',
    providerOptions: { resolution: '8K' },
    regionControlData: { kind: 'markup', layer: inputs[0] },
  }), 'google/gemini-nano-banana-3');
  expect(result.kind).toBe('sync');
  const [url, init] = fetch.mock.lastCall!;
  expect(url).toBe('https://openrouter.ai/api/v1/images');
  expect(JSON.parse(String(init?.body))).toEqual({
    model: 'google/gemini-nano-banana-3', prompt: 'A cat wearing a space helmet', resolution: '8K', aspect_ratio: '1:8',
    ...(editing && { input_references: dataUrls.map(url => ({ type: 'image_url', image_url: { url } })) }),
  });
});

it.each([false, true])('preserves fal-supplied poll and result URLs (editing=%s)', async editing => {
  const statusUrl = 'https://queue.fal.run/google/nano-banana-3/requests/test/status';
  const responseUrl = 'https://queue.fal.run/google/nano-banana-3/requests/test';
  const fetch = mockFetch({ request_id: 'test', status_url: statusUrl, response_url: responseUrl });
  fetch.mockImplementationOnce(async () => Response.json({ request_id: 'test', status_url: statusUrl, response_url: responseUrl }))
    .mockImplementationOnce(async () => Response.json({ status: 'COMPLETED' }))
    .mockImplementationOnce(async () => Response.json({ images: [{ url: 'https://cdn.fal.media/result.png' }] }));
  const provider = new FalProvider();
  const result = await provider.submit(makeNormalizedRequest({
    mode: editing ? 'image-to-image' : 'text-to-image',
    inputImages: editing ? inputs : undefined,
    providerOptions: { resolution: '8K', mask_url: dataUrls[0] },
    regionControlData: { kind: 'markup', layer: inputs[0] },
  }), 'google/nano-banana-3');
  expect(result).toMatchObject({ kind: 'async', handle: { model: 'google/nano-banana-3', statusUrl, responseUrl } });
  if (result.kind !== 'async') throw new Error('Expected a fal queue handle');
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe(`https://queue.fal.run/google/nano-banana-3${editing ? '/edit' : ''}`);
  expect(JSON.parse(String(init?.body))).toEqual({
    prompt: 'A cat wearing a space helmet', aspect_ratio: 'auto', num_images: 1,
    output_format: 'png', limit_generations: true, resolution: '8K',
    ...(editing && { image_urls: dataUrls }),
  });
  expect(await provider.poll(result.handle)).toMatchObject({ status: 'completed' });
  expect(fetch.mock.calls.slice(1).map(([url]) => url)).toEqual([statusUrl, responseUrl]);
});

it.each([1, 2, 3, 4, 5])('edits %i ordered image(s) on xAI', async count => {
  const fetch = mockFetch(imageResponse);
  const result = await new XaiProvider().submit(makeNormalizedRequest({
    mode: 'image-to-image',
    inputImages: inputs.slice(0, count),
    aspectRatio: '5:2',
    providerOptions: { resolution: '1.5K' },
    regionControlData: { kind: 'markup', layer: inputs[0] },
  }), 'grok-imagine-image-2.0');
  expect(result).toMatchObject({ kind: 'sync', images: [{ url: 'data:image/jpeg;base64,AA==' }] });
  const [url, init] = fetch.mock.lastCall!;
  const images = dataUrls.slice(0, count).map(url => ({ type: 'image_url', url }));
  expect(url).toBe('https://api.x.ai/v1/images/edits');
  expect(JSON.parse(String(init?.body))).toEqual({
    model: 'grok-imagine-image-2.0', n: 1, prompt: 'A cat wearing a space helmet',
    response_format: 'b64_json', resolution: '1.5k', aspect_ratio: '5:2',
    ...(count === 1 ? { image: images[0] } : { images }),
  });
});

it('rejects six xAI references before submitting', async () => {
  const fetch = mockFetch(imageResponse);
  expect(await new XaiProvider().submit(makeNormalizedRequest({
    mode: 'image-to-image', inputImages: inputs.slice(0, 6),
  }), 'grok-imagine-image-2.0')).toMatchObject({ kind: 'failed', error: { retryable: false } });
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ['1:1', '1024x1024'], ['13:19', '832x1216'], ['19:13', '1216x832'],
  ['7:9', '896x1152'], ['9:7', '1152x896'], ['4:7', '768x1344'],
  ['7:4', '1344x768'], ['7:3', '1568x672'],
])('maps MOSS-Image %s to %s', async (aspectRatio, size) => {
  const fetch = mockFetch({ images: [{ url: 'https://cdn.siliconflow.cn/result.png' }] });
  const provider = new SiliconFlowProvider();
  expect(await provider.submit(makeNormalizedRequest({ aspectRatio }), 'OpenMOSS-Team/MOSS-Image'))
    .toMatchObject({ kind: 'sync' });
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body)).image_size).toBe(size);
});

it('rejects an explicit unsupported MOSS-Image pixel size', async () => {
  const fetch = mockFetch({});
  expect(await new SiliconFlowProvider().submit(makeNormalizedRequest({
    width: 720, height: 1280,
  }), 'OpenMOSS-Team/MOSS-Image')).toMatchObject({ kind: 'failed' });
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ['doubao-seedream-4-0-20260415', '4K', '5504x3040'],
  ['doubao-seedream-5-0-pro-260628', '1K', '1424x800'],
  ['doubao-seedream-5-0-flash-260915', '4K', '2816x1584'],
  ['doubao-seedream-5-5-261028', '2K', '2816x1584'],
])('maps %s tier %s to %s and reads its default MIME', async (model, tier, size) => {
  const fetch = mockFetch({ data: [{ b64_json: 'AA==' }] });
  expect(await new DoubaoProvider().submit(makeNormalizedRequest({
    aspectRatio: '16:9', providerOptions: { size: tier },
  }), model)).toMatchObject({
    kind: 'sync', images: [{ contentType: model.includes('5-5') ? 'image/png' : 'image/jpeg' }],
  });
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body)).size).toBe(size);
});

it('accepts 3840x2160 for Seedream 5.5 and rejects resolutions outside the pixel bounds', async () => {
  const fetch = mockFetch({ data: [{ b64_json: 'AA==' }] });
  const provider = new DoubaoProvider();
  const submit = (width: number, height: number) => provider.submit(
    makeNormalizedRequest({ width, height }), 'doubao-seedream-5-5-261028',
  );
  expect(await submit(3840, 2160)).toMatchObject({ kind: 'sync' });
  expect(await submit(3840, 2161)).toMatchObject({ kind: 'failed' });
  expect(await submit(512, 512)).toMatchObject({ kind: 'failed' });
  expect(fetch).toHaveBeenCalledTimes(1);
});
