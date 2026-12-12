import { randomFillSync, randomUUID } from 'node:crypto';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import {
  createGenerationAndJob, db, getGenerationJob, getGenerationWithJobsAndImages, modelPreferences, updateGenerationJob,
} from '../../src/lib/db';
import { createRemoteImageIfAbsent } from '../../src/lib/db/queries/images';
import { advance } from '../../src/lib/job-engine/lifecycle';
import { listModelPreferences } from '../../src/lib/library/model-prefs';
import { listProviderConfigurations } from '../../src/lib/provider-config/service';
import { openDeliverableImage } from '../../src/lib/library/images';
import { GET as readGeneration } from '../../src/app/api/generations/[id]/route';
import { createIntegrationRuntime } from '../helpers/integration';
import { payload, post, upload } from '../helpers/image-inputs';

const advanceJob = (id: string) => advance(getGenerationJob(id, db)!, db);

let runtime: ReturnType<typeof createIntegrationRuntime>;
beforeEach(() => {
  runtime = createIntegrationRuntime();
  vi.stubEnv('JOB_WORKER_ENABLED', 'false');
  for (const credential of ['FAL_KEY', 'ZENMUX_API_KEY', 'ARK_API_KEY', 'GEMINI_API_KEY', 'XAI_API_KEY']) {
    vi.stubEnv(credential, 'catalog-test-key');
  }
});

afterEach(() => {
  runtime.cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const retired = [
  ['doubao', 'doubao-seedream-4-0-250828'],
  ['doubao', 'doubao-seedream-4-5-251128'],
  ['doubao', 'doubao-seedream-5-0-lite-260128'],
  ['doubao', 'doubao-seedream-5-0-260128'],
  ['fal', 'fal-ai/gpt-image-1/text-to-image'],
  ['fal', 'fal-ai/gpt-image-1.5'],
  ['zenmux', 'openai/gpt-image-1.5'],
] as const;

it.each(retired)('preserves historical %s/%s preferences and rejects new or queued submissions', async (provider, model) => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const createdAt = new Date().toISOString();
  db.insert(modelPreferences).values({ provider, model, enabled: false, updatedAt: createdAt }).run();
  expect(listModelPreferences(db)).toMatchObject([{ provider, model, enabled: false }]);
  const config = listProviderConfigurations(db).find(entry => entry.providerId === provider)!;
  expect(config.models.map(item => item.model)).not.toContain(model);
  expect(config.enabledModelCount).toBe(config.availableModelCount);

  const request = { prompt: 'An edited garden', mode: 'text-to-image' as const };
  const result = await post({ ...request, clientRequestId: randomUUID(), targets: [{ provider, model }], sessionId: 'default-session' });
  expect(result.status).toBe(400);
  expect(await result.json()).toMatchObject({
    error: { code: 'MODEL_RETIRED', message: expect.stringContaining('Choose an available model'), retryable: false },
  });

  createGenerationAndJob(
    { id: 'old', sessionId: 'default-session', prompt: request.prompt, status: 'pending', createdAt, updatedAt: createdAt },
    {
      id: 'job', generationId: 'old', provider, model, status: 'pending', phase: 'queued',
      requestSnapshot: JSON.stringify(request), requestSnapshotVersion: 2, createdAt, updatedAt: createdAt,
    },
    db,
  );
  await expect(advanceJob('job')).resolves.toBe('failed');
  const detail = await (await readGeneration(new Request('http://localhost'), {
    params: Promise.resolve({ id: 'old' }),
  })).json();
  expect(detail.jobs[0]).toMatchObject({
    provider, model, status: 'failed',
    error: { code: 'MODEL_RETIRED', message: expect.stringContaining('Choose an available model'), retryable: false },
  });
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ['fal', 'fal-ai/gpt-image-1/text-to-image', 'https://cdn.fal.media/image.png'],
  ['fal', 'fal-ai/gpt-image-1.5', 'https://cdn.fal.ai/image.png'],
  ['zenmux', 'openai/gpt-image-1.5', 'https://cdn.zenmux.ai/image.png'],
] as const)('keeps %s/%s historical remote images readable', (provider, model, url) => {
  const createdAt = new Date().toISOString();
  createGenerationAndJob(
    { id: 'old', sessionId: 'default-session', prompt: 'Garden', status: 'completed', createdAt, updatedAt: createdAt },
    { id: 'job', generationId: 'old', provider, model, status: 'completed', phase: 'terminal', createdAt, updatedAt: createdAt },
    db,
  );
  createRemoteImageIfAbsent({
    id: 'historical-image', jobId: 'job', index: 0, remoteUrl: url, contentType: 'image/png',
    width: null, height: null, remoteExpiresAt: null, createdAt,
  }, db);
  expect(openDeliverableImage('historical-image', db)).toMatchObject({ kind: 'remote', url, provider });
});

it.each([true, false])('polls a persisted retired fal handle when its queue route is reachable=%s', async reachable => {
  const createdAt = new Date().toISOString();
  const model = 'fal-ai/gpt-image-1.5';
  const responseUrl = `https://queue.fal.run/${model}/requests/old-handle`;
  const statusUrl = responseUrl + '/status';
  const fetch = vi.fn(async (url: string) => {
    if (!reachable) return Response.json({ detail: 'Request unavailable' }, { status: 404 });
    return url === statusUrl ? Response.json({ status: 'COMPLETED' })
      : Response.json({ images: [{ url: 'https://cdn.fal.media/image.png', content_type: 'image/png' }] });
  });
  vi.stubGlobal('fetch', fetch);
  createGenerationAndJob(
    { id: 'old', sessionId: 'default-session', prompt: 'Garden', status: 'pending', createdAt, updatedAt: createdAt },
    {
      id: 'job', generationId: 'old', provider: 'fal', model, status: 'pending', phase: 'polling',
      requestSnapshot: JSON.stringify({ prompt: 'Garden', mode: 'text-to-image' }), requestSnapshotVersion: 2,
      createdAt, updatedAt: createdAt,
    }, db,
  );
  updateGenerationJob('job', {
    updatedAt: createdAt,
    providerHandle: JSON.stringify({
      providerId: 'fal', model, externalId: 'old-handle', statusUrl, responseUrl, cancelUrl: null, submittedAt: createdAt,
    }),
  }, db);
  await expect(advanceJob('job')).resolves.toBe(reachable ? 'advanced' : 'failed');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(reachable ? [statusUrl, responseUrl] : [statusUrl]);
  const job = getGenerationWithJobsAndImages('old', db)!.jobs[0];
  if (reachable) expect(job.phase).toBe('storing');
  else expect(JSON.parse(job.error!)).toMatchObject({ code: 'MODEL_RETIRED', retryable: false });
});

it('runs a five-image xAI edit through HTTP admission, preparation and result storage', async () => {
  const inputs = await Promise.all(Array.from({ length: 6 }, (_, index) => upload(index + 1)));
  const jpeg = await sharp({ create: { width: 120, height: 48, channels: 3, background: 'green' } }).jpeg().toBuffer();
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ data: [{ b64_json: jpeg.toString('base64'), mime_type: 'image/jpeg' }] }));
  vi.stubGlobal('fetch', fetch);
  const overrides = {
    targets: [{ provider: 'xai' as const, model: 'grok-imagine-image-2.0' }],
    providerOptions: { resolution: '1.5K' }, aspectRatio: '5:2',
  };
  expect((await post(payload(inputs, overrides))).status).toBe(400);
  const response = await post(payload(inputs.slice(0, 5), overrides));
  expect(response.status).toBe(202);
  const { id } = await response.json();
  const jobId = getGenerationWithJobsAndImages(id, db)!.jobs[0].id;
  await expect(advanceJob(jobId)).resolves.toBe('advanced');
  await expect(advanceJob(jobId)).resolves.toBe('completed');
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe('https://api.x.ai/v1/images/edits');
  expect(JSON.parse(String(init?.body))).toMatchObject({
    images: Array.from({ length: 5 }, () => ({ type: 'image_url', url: expect.stringMatching(/^data:image\/png;base64,/) })),
    resolution: '1.5k', aspect_ratio: '5:2',
  });
});

it('stores a genuine 8192×8192 inline PNG larger than the old HTTP and image caps', async () => {
  const edge = 8192;
  // The noisy portion alone exceeds both old caps after encoding. The rest
  // compresses quickly so the test does not have to write a 192 MiB PNG.
  const pixels = Buffer.alloc(edge * edge * 3);
  randomFillSync(pixels, 0, 30 * 1024 * 1024);
  const png = await sharp(pixels, { raw: { width: edge, height: edge, channels: 3 } })
    .png({ compressionLevel: 1 }).toBuffer();
  expect(png.length).toBeGreaterThan(27 * 1024 * 1024);
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const json = JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] } }],
    });
    return new Response(json, { headers: { 'Content-Length': String(json.length), 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetch);
  const response = await post(payload([], {
    mode: 'text-to-image', providerOptions: { imageSize: '8K' },
    targets: [{ provider: 'google', model: 'gemini-nano-banana-3' }],
  }));
  expect(response.status).toBe(202);
  const { id } = await response.json();
  const jobId = getGenerationWithJobsAndImages(id, db)!.jobs[0].id;
  await expect(advanceJob(jobId)).resolves.toBe('advanced');
  await expect(advanceJob(jobId)).resolves.toBe('completed');
  const image = getGenerationWithJobsAndImages(id, db)!.images[0];
  expect(image).toMatchObject({ contentType: 'image/png', sizeBytes: png.length });
  expect(await sharp(path.join(runtime.storage.tempDir, image.storagePath!)).metadata())
    .toMatchObject({ width: edge, height: edge, format: 'png' });
}, 20_000);
