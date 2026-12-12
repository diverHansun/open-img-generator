import fs from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { eq, sql } from 'drizzle-orm';
import { http, HttpResponse } from 'msw';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as detail } from '../../src/app/api/generations/[id]/route';
import {
  db, generationAnnotations, generationJobs, getGenerationJob, uploads,
} from '../../src/lib/db';
import * as rows from '../../src/lib/db/queries/generation-annotations';
import * as edit from '../../src/lib/image-edit';
import * as svg from '../../src/lib/image-edit/markup/svg';
import type { AnnotationSet } from '../../src/lib/image-edit/contract';
import { advance } from '../../src/lib/job-engine/lifecycle';
import { cancelGeneration } from '../../src/lib/job-engine/orchestrator';
import { runWorkerOnce } from '../../src/lib/job-engine/worker';
import * as media from '../../src/lib/media-input';
import { tryAcquire } from '../../src/lib/media-input/semaphore';
import { getById } from '../../src/lib/providers';
import * as specs from '../../src/lib/providers/model-spec-index';
import { payload, post, upload } from '../helpers/image-inputs';
import { createIntegrationRuntime } from '../helpers/integration';
import { registerMswLifecycle } from '../msw/lifecycle';
import { server } from '../msw/server';

registerMswLifecycle();
const direct = { provider: 'openai', model: 'gpt-image-2.6-sunburst' } as const;
const router = { provider: 'openrouter', model: 'openai/gpt-image-2.6-sunburst' } as const;
const secret = '只在提示词中出现🥤';
const annotations: AnnotationSet = { version: 1, items: [{ kind: 'point', x: 0.25, y: 0.75, comment: secret }] };
let runtime: ReturnType<typeof createIntegrationRuntime>;
beforeEach(() => {
  runtime = createIntegrationRuntime();
  vi.stubEnv('OPENAI_API_KEY', 'test');
  vi.stubEnv('OPENROUTER_API_KEY', 'test');
  vi.stubEnv('JOB_WORKER_ENABLED', 'false');
  vi.stubEnv('APP_LOG_DIR', path.join(runtime.database.tempDir, 'logs'));
  vi.stubEnv('APP_FILE_LOG_ENABLED', '1');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  runtime.cleanup();
});

const getView = (id: string) => detail(new Request('http://localhost'), { params: Promise.resolve({ id }) });
async function admit(annotated = true) {
  const response = await post(payload([await upload(1, 'main')], { annotations: annotated ? annotations : undefined, targets: [direct] }));
  expect(response.status).toBe(202);
  const { id } = await response.json();
  return db.select().from(generationJobs).where(eq(generationJobs.generationId, id)).get()!;
}
const adapter = () => getById('openai')!;

it.each([
  { code: 'insufficient_quota', type: 'other_error' },
  { type: 'insufficient_quota' },
])('fails OpenAI HTTP 429 with %o without entering waitingForProvider', async (error) => {
  const job = await admit(false);
  const upstream = vi.fn(() => HttpResponse.json({ error }, {
    status: 429,
    headers: { 'Retry-After': '30' },
  }));
  server.use(http.post('https://api.openai.com/v1/images/edits', upstream));

  expect(await advance(job, db)).toBe('failed');
  expect(upstream).toHaveBeenCalledOnce();
  expect(getGenerationJob(job.id, db)).toMatchObject({
    phase: 'terminal',
    status: 'failed',
    nextPollAt: null,
  });
  const view = await (await getView(job.generationId)).json();
  expect(view.status).toBe('failed');
  expect(view.jobs[0]).toMatchObject({
    error: {
      code: 'QUOTA_EXCEEDED',
      retryable: false,
      diagnostic: { category: 'billing_or_access', providerCode: 'insufficient_quota' },
    },
  });
  expect(view.jobs[0]).not.toHaveProperty('waitingForProvider');
});

it('DIS-1..3/PRV-1..2 compiles independently for each upright, resized main image and sends both protocols', async () => {
  const source = await sharp({ create: { width: 4096, height: 2048, channels: 3, background: 'teal' } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const main = await upload(3, 'main', source);
  const reference = await upload(1);
  // Upload normalizes new files. An older stored original still needs EXIF rotation at dispatch.
  const file = db.select().from(uploads).where(eq(uploads.id, main.id)).get()!;
  await fs.writeFile(path.join(runtime.storage.tempDir, file.storagePath!), source);
  const originalSpec = specs.getModelSpec;
  vi.spyOn(specs, 'getModelSpec').mockImplementation((provider, model) => {
    const spec = originalSpec(provider, model)!;
    return { ...spec, imageInputLimits: { ...spec.imageInputLimits!, maxEdge: provider === 'openai' ? 512 : 256 } };
  });
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } }).png().toBuffer();
  const ok = () => HttpResponse.json({ data: [{ b64_json: png.toString('base64'), content_type: 'image/png' }] });
  type DirectImage = { image_url: string };
  type RouterImage = { type: string; image_url: { url: string } };
  const bodies: { provider: string; image: string; layer: string; reference: string; prompt: string }[] = [];
  server.use(
    http.post('https://api.openai.com/v1/images/edits', async ({ request }) => {
      const body = await request.json() as { images: DirectImage[]; markup: DirectImage; prompt: string };
      expect(body).not.toHaveProperty('mask');
      expect(Object.keys(body.markup)).toEqual(['image_url']);
      bodies.push({ provider: 'openai', image: body.images[0].image_url, layer: body.markup.image_url,
        reference: body.images[1].image_url, prompt: body.prompt });
      return ok();
    }),
    http.post('https://openrouter.ai/api/v1/images', async ({ request }) => {
      const body = await request.json() as { input_references: RouterImage[]; markup: RouterImage; prompt: string };
      expect(body).not.toHaveProperty('mask');
      expect(body.markup).toEqual({ type: 'image_url', image_url: { url: expect.any(String) } });
      bodies.push({ provider: 'openrouter', image: body.input_references[0].image_url.url, layer: body.markup.image_url.url,
        reference: body.input_references[1].image_url.url, prompt: body.prompt });
      return ok();
    }),
  );
  const layers = vi.spyOn(svg, 'buildMarkupSvg');
  const response = await post(payload([reference, main], { targets: [direct, router], annotations }));
  expect(response.status).toBe(202);
  const { id } = await response.json();
  await getView(id);
  expect(bodies).toHaveLength(0);
  await runWorkerOnce({ db });
  await runWorkerOnce({ db });
  expect((await (await getView(id)).json()).status).toBe('completed');
  expect(bodies.map(b => b.provider).sort()).toEqual(['openai', 'openrouter']);
  expect(layers).toHaveBeenCalledTimes(2);
  for (const { value } of layers.mock.results) {
    expect(value).not.toContain(secret);
    expect(value).not.toContain('base64');
  }
  const logs = await fs.readFile(path.join(runtime.database.tempDir, 'logs/app.jsonl'), 'utf8');
  expect(logs).not.toContain(secret);
  expect(logs).not.toContain('base64');
  for (const { provider, image, layer, reference: ref, prompt } of bodies) {
    const height = provider === 'openai' ? 512 : 256;
    const width = height / 2;
    const decode = (url: string) => sharp(Buffer.from(url.split(',')[1], 'base64'));
    const upright = await decode(image).metadata();
    expect(upright).toMatchObject({ width, height, format: 'jpeg' });
    expect(upright.exif).toBeUndefined();
    expect(await decode(ref).metadata()).toMatchObject({ width: 64, height: 64 });
    expect(layer.startsWith('data:image/png;base64,')).toBe(true);
    expect(await decode(layer).metadata()).toMatchObject({ width, height, format: 'png', channels: 4, hasAlpha: true });
    const pixels = await decode(layer).raw().toBuffer();
    const offset = ((height * 0.75) * width + width * 0.25) * 4;
    expect([...pixels.subarray(offset, offset + 4)]).toEqual([37, 99, 235, 255]);
    expect(pixels[3]).toBe(0);
    expect(prompt).toContain('标记 1（点）：' + secret);
  }
});

it('sends coloured doodles as their own colours in the layer and names them in the prompt', async () => {
  const doodles: AnnotationSet = { version: 1, items: [
    { kind: 'brush', strokeWidth: 0.05, color: 'blue', strokes: [{ points: [0.1, 0.5, 0.9, 0.5] }, { points: [0.1, 0.2, 0.9, 0.2] }] },
    { kind: 'brush', strokeWidth: 0.05, color: '#ec4899', strokes: [{ points: [0.1, 0.7, 0.9, 0.7] }] },
    { kind: 'point', x: 0.5, y: 0.85, comment: secret },
  ] };
  const response = await post(payload([await upload(1, 'main')], { annotations: doodles, targets: [direct] }));
  expect(response.status).toBe(202);
  const { id } = await response.json();
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } }).png().toBuffer();
  let sent: { layer: string; prompt: string } | null = null;
  server.use(http.post('https://api.openai.com/v1/images/edits', async ({ request }) => {
    const body = await request.json() as { markup: { image_url: string }; prompt: string };
    sent = { layer: body.markup.image_url, prompt: body.prompt };
    return HttpResponse.json({ data: [{ b64_json: png.toString('base64'), content_type: 'image/png' }] });
  }));
  await runWorkerOnce({ db });
  const view = await (await getView(id)).json();
  expect(view.status).toBe('completed');
  // The stored set keeps the colour, so the history overlay draws the same blue.
  expect(view.annotations.items[0]).toMatchObject({ kind: 'brush', color: 'blue' });
  expect(sent!.prompt).toContain('标记 1（点）：' + secret);
  expect(view.annotations.items[1]).toMatchObject({ kind: 'brush', color: '#EC4899' });
  expect(sent!.prompt).toContain('另有蓝色、#EC4899画笔涂鸦（没有编号）');
  const layer = sharp(Buffer.from(sent!.layer.split(',')[1], 'base64'));
  const { width, height } = await layer.metadata();
  const pixels = await layer.raw().toBuffer();
  const at = (x: number, y: number) => [...pixels.subarray((y * width! + x) * 4, (y * width! + x) * 4 + 4)];
  const sample = at(Math.floor(width! / 2), Math.floor(0.5 * (height! - 1)));
  [37, 99, 235].forEach((v, i) => expect(Math.abs(sample[i] - v)).toBeLessThanOrEqual(2));
  expect(sample[3]).toBe(204);
  const custom = at(Math.floor(width! / 2), Math.floor(0.7 * (height! - 1)));
  [236, 72, 153, 204].forEach((v, i) => expect(Math.abs(custom[i] - v)).toBeLessThanOrEqual(2));
});

it.each(['references only', 'missing row', 'unknown format', 'bad JSON', 'bad point', 'renderer', 'unsupported'] as const)(
  'DIS-4b..6 fails before submit for %s', async fault => {
    const job = await admit();
    const submit = vi.spyOn(adapter(), 'submit');
    if (fault === 'references only') {
      const snapshot = JSON.parse(job.requestSnapshot!);
      snapshot.inputs[0].role = 'reference';
      db.update(generationJobs).set({ requestSnapshot: JSON.stringify(snapshot) }).run();
    }
    if (fault === 'missing row') db.delete(generationAnnotations).run();
    if (fault === 'unknown format') db.update(generationAnnotations).set({ formatVersion: 7 }).run();
    if (fault === 'bad JSON') db.update(generationAnnotations).set({ annotationsJson: secret }).run();
    if (fault === 'bad point') db.update(generationAnnotations).set({
      annotationsJson: JSON.stringify({ version: 1, items: [{ ...annotations.items[0], x: 2 }] }),
    }).run();
    if (fault === 'renderer') vi.spyOn(edit, 'compileRegionControl').mockRejectedValue(Error(secret + 'data:image/png;base64,AAAA'));
    if (fault === 'unsupported') {
      const spec = specs.getModelSpec(direct.provider, direct.model)!;
      vi.spyOn(specs, 'getModelSpec').mockReturnValue({ ...spec, capabilities: {
        ...spec.capabilities, imageInput: { ...spec.capabilities.imageInput!, regionControl: undefined },
      } });
    }
    expect(await advance(getGenerationJob(job.id)!, db)).toBe('failed');
    const stored = getGenerationJob(job.id)!;
    expect(stored.phase).toBe('terminal');
    expect(JSON.parse(stored.error!)).toMatchObject({
      code: fault === 'unsupported' ? 'INVALID_REQUEST' : 'ANNOTATION_INVALID', retryable: false,
      ...(fault === 'bad point' ? { annotationNumber: 1 } : {}),
    });
    expect(stored.error).not.toContain(secret);
    expect(stored.error).not.toContain('base64');
    const logs = await fs.readFile(path.join(runtime.database.tempDir, 'logs/app.jsonl'), 'utf8');
    expect(logs).not.toContain(secret);
    expect(logs).not.toContain('base64');
    expect(submit).not.toHaveBeenCalled();
  },
);

it.each([{ inputs: undefined }, { inputs: [] }])('leaves a malformed v3 snapshot with inputs=$inputs to the worker', async ({ inputs }) => {
  const job = await admit();
  db.update(generationJobs).set({ requestSnapshot: JSON.stringify({ ...JSON.parse(job.requestSnapshot!), inputs }) }).run();
  const submit = vi.spyOn(adapter(), 'submit');
  await getView(job.generationId);
  expect(getGenerationJob(job.id)!.phase).toBe('queued');
  expect((await runWorkerOnce({ db })).failed).toBe(1);
  expect(JSON.parse(getGenerationJob(job.id)!.error!).code).toBe('INTERNAL_ERROR');
  expect(submit).not.toHaveBeenCalled();
});

it('retries SQLITE_BUSY without entering the provider submission path', async () => {
  const job = await admit();
  const locker = new Database(runtime.database.tempFile);
  const read = rows.getGenerationAnnotations;
  db.run(sql`PRAGMA busy_timeout = 0`);
  const lookup = vi.spyOn(rows, 'getGenerationAnnotations').mockImplementationOnce((...args) => {
    locker.exec('BEGIN EXCLUSIVE');
    try { return read(...args); }
    finally { locker.exec('ROLLBACK'); }
  });
  const submit = vi.spyOn(adapter(), 'submit');
  try {
    expect(await advance(job, db)).toBe('retried');
    expect(lookup.mock.results[0]).toMatchObject({ type: 'throw', value: { code: 'SQLITE_BUSY' } });
    expect(getGenerationJob(job.id)).toMatchObject({ phase: 'queued', attemptCount: 1, pollLeaseUntil: null });
    expect(submit).not.toHaveBeenCalled();
  } finally { locker.close(); }
});

it('DIS-7 regenerates the PNG on a safe submit retry', async () => {
  const job = await admit();
  const compile = vi.spyOn(edit, 'compileRegionControl');
  const submit = vi.spyOn(adapter(), 'submit')
    .mockResolvedValueOnce({ kind: 'failed', error: { code: 'TIMEOUT', message: 'fixture', retryable: true, disposition: 'not_started' } })
    .mockResolvedValueOnce({ kind: 'failed', error: { code: 'INVALID_REQUEST', message: 'fixture', retryable: false } });
  expect(await advance(job, db)).toBe('retried');
  db.update(generationJobs).set({ nextPollAt: '2000' }).run();
  expect(await advance(getGenerationJob(job.id)!, db)).toBe('failed');
  expect(compile).toHaveBeenCalledTimes(2);
  const [first, second] = submit.mock.calls.map(([req]) => req.regionControlData!.layer.bytes);
  expect(first).not.toBe(second);
  expect((await sharp(first).raw().toBuffer()).equals(await sharp(second).raw().toBuffer())).toBe(true);
});

it('DIS-8 checks cancellation after markup rendering and before submit', async () => {
  const job = await admit();
  const compile = edit.compileRegionControl;
  vi.spyOn(edit, 'compileRegionControl').mockImplementation(async (...args) => {
    const rendering = compile(...args);
    await cancelGeneration(job.generationId, { db });
    return rendering;
  });
  const submit = vi.spyOn(adapter(), 'submit');
  await runWorkerOnce({ db });
  expect(getGenerationJob(job.id)!.status).toBe('cancelled');
  expect(submit).not.toHaveBeenCalled();
});

it('DIS-9 holds the same slot while compiling and throughout an in-flight submit', async () => {
  const job = await admit();
  const held: Array<() => void> = [];
  for (let slot = tryAcquire(); slot; slot = tryAcquire()) held.push(slot);
  const compile = edit.compileRegionControl;
  vi.spyOn(edit, 'compileRegionControl').mockImplementation((...args) => {
    expect(tryAcquire()).toBeNull();
    return compile(...args);
  });
  let finish!: () => void;
  const barrier = new Promise<void>(resolve => { finish = resolve; });
  const submit = vi.spyOn(adapter(), 'submit').mockImplementation(async () => {
    await barrier;
    return { kind: 'failed', error: { code: 'INVALID_REQUEST', message: 'fixture', retryable: false } };
  });
  try {
    expect(await advance(job, db)).toBe('skipped');
    expect(getGenerationJob(job.id)).toMatchObject({ phase: 'queued', attemptCount: 0, pollLeaseUntil: null });
    held.pop()!();
    const tick = advance(job, db);
    try {
      await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
      expect(tryAcquire()).toBeNull();
    } finally { finish(); await tick; }
    const slot = tryAcquire();
    expect(slot).toBeTypeOf('function');
    slot!();
  } finally { held.forEach(release => release()); }
});

it('bounds stalled markup compilation by the time left after input preparation', async () => {
  const job = await admit();
  const prepare = media.prepareInputImages;
  let deadline: number | undefined;
  vi.spyOn(media, 'prepareInputImages').mockImplementation(async (...args) => {
    const result = await prepare(...args);
    deadline = args[2]!.deadline!;
    vi.spyOn(performance, 'now').mockReturnValue(deadline - 10);
    return result;
  });
  const compile = vi.spyOn(edit, 'compileRegionControl').mockImplementation(() => new Promise(() => {}));
  const submit = vi.spyOn(adapter(), 'submit');
  expect(await advance(job, db)).toBe('retried');
  expect(compile.mock.calls[0][3]).toBe(deadline);
  expect(submit).not.toHaveBeenCalled();
});

it('DIS-10 builds an ordinary image request without reading annotations or rendering a layer', async () => {
  const job = await admit(false);
  const read = vi.spyOn(rows, 'getGenerationAnnotations');
  const compile = vi.spyOn(edit, 'compileRegionControl');
  const submit = vi.spyOn(adapter(), 'submit').mockResolvedValue({
    kind: 'failed', error: { code: 'INVALID_REQUEST', message: 'fixture', retryable: false },
  });
  await advance(job, db);
  expect(submit).toHaveBeenCalledOnce();
  expect(submit.mock.calls[0][0]).not.toHaveProperty('regionControlData');
  expect(read).not.toHaveBeenCalled();
  expect(compile).not.toHaveBeenCalled();
});
