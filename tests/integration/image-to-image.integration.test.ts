import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sql, eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { http, HttpResponse } from 'msw';
import { registerMswLifecycle } from '../msw/lifecycle';
import { server } from '../msw/server';
import { createIntegrationRuntime } from '../helpers/integration';
import { payload, post, seedream, upload } from '../helpers/image-inputs';
import { db, uploads, generationJobs, getGenerationWithJobsAndImages } from '../../src/lib/db';
import { GET as detail } from '../../src/app/api/generations/[id]/route';
import { DELETE as deleteImage } from '../../src/app/api/images/[id]/route';
import { cancelGeneration, submitGeneration } from '../../src/lib/job-engine/orchestrator';
import { runWorkerOnce } from '../../src/lib/job-engine/worker';
import { advance } from '../../src/lib/job-engine/lifecycle';
import { getById } from '../../src/lib/providers';
import type { DoubaoProvider } from '../../src/lib/providers/adapters/doubao';
import * as specs from '../../src/lib/providers/model-spec-index';
import * as media from '../../src/lib/media-input';
import { tryAcquire } from '../../src/lib/media-input/semaphore';
import { cleanupStoredImages } from '../../src/lib/storage';
import { deleteSession } from '../../src/lib/library/sessions';

registerMswLifecycle();
let runtime: ReturnType<typeof createIntegrationRuntime>;
let png: Buffer;
const endpoint = 'https://ark.cn-beijing.volces.com/api/v3/images/generations';
beforeEach(async () => {
  runtime = createIntegrationRuntime();
  vi.stubEnv('ARK_API_KEY', 'test');
  vi.stubEnv('JOB_WORKER_ENABLED', 'false');
  png = await sharp({ create: { width: 128, height: 64, channels: 3, background: 'green' } }).png().toBuffer();
});
afterEach(() => {
  delete (globalThis as typeof globalThis & { mediaInputSemaphore?: unknown }).mediaInputSemaphore;
  vi.restoreAllMocks();
  runtime.cleanup();
  vi.unstubAllEnvs();
});

const job = (id: string) => getGenerationWithJobsAndImages(id, db)!.jobs[0];
const view = async (id: string) => (await detail(new Request('http://localhost'), { params: Promise.resolve({ id }) })).json();
const adapter = () => getById('doubao')!;
const goodResponse = () => HttpResponse.json({ data: [{ b64_json: png.toString('base64'), content_type: 'image/png', size: '128x64' }] });
const storedUpload = (id: string) => db.select().from(uploads).where(eq(uploads.id, id)).get()!;
const reopen = (id: string) => db.update(generationJobs).set({nextPollAt: '2000'}).where(eq(generationJobs.id, id)).run();

it('admits once, retains queued files, sends one ordered Seedream payload, and exposes input tombstones', async () => {
  const tagged = await sharp(png).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const main = await upload(8, 'main', Buffer.concat([tagged, Buffer.alloc(8 * 1024 * 1024)]));
  const ref1 = await upload(5, 'reference', png);
  const ref2 = await upload(2);
  const body = payload([ref1, main, ref2]);
  const { id } = await (await post(body)).json();
  const calls: Array<{ image: string[]; prompt: string }> = [];
  server.use(http.post(endpoint, async ({ request }) => {
    calls.push(await request.json() as typeof calls[number]);
    return goodResponse();
  }));
  const pending = await view(id);
  expect(pending.inputs.map((i: {number: number}) => i.number)).toEqual([2,5,8]);
  expect(pending.inputs[2]).toMatchObject({ url: '/api/uploads/' + main.id, width: 64, height: 128, removed: false });
  const sent = '第 1 张图是图8，是要修改的主图；第 2–3 张图依次是图2、图5，是参考图。\n\n画星空';
  expect(pending.prompt).toBe('画星空');
  expect(pending.jobs[0].sentPrompt).toBe(sent);
  expect(job(id)).toMatchObject({ phase: 'queued', attemptCount: 0, requestSnapshotVersion: 2 });
  expect(JSON.parse(job(id).requestSnapshot!)).toEqual({
    mode: 'image-to-image', prompt: sent, inputs: [main, ref2, ref1], aspectRatio: '9:16',
  });
  expect((await (await post(body)).json()).id).toBe(id);
  expect((await post({ ...body, inputs: [main] })).status).toBe(409);
  expect((await post({ ...body, roleNote: true })).status).toBe(409);
  db.run(sql`UPDATE uploads SET created_at='2000'`);
  expect(cleanupStoredImages({ retentionDays: 0 }).skipped).toBe(false);
  expect(calls).toHaveLength(0);
  await runWorkerOnce();
  expect(calls).toHaveLength(1);
  expect(calls[0].prompt).toBe(sent);
  expect(calls[0].image).toHaveLength(3);
  expect(calls[0].image[2]).toBe('data:image/png;base64,' + png.toString('base64'));
  const edited = await sharp(Buffer.from(calls[0].image[0].split(',')[1], 'base64')).metadata();
  expect(edited.height).toBeLessThan(128);
  expect(edited.width).toBeLessThan(edited.height);
  expect(calls[0].image[0].length).toBeLessThanOrEqual(10 * 1024 * 1024);
  expect(edited.exif).toBeUndefined();
  await runWorkerOnce();
  const done = await view(id);
  expect(done.status, JSON.stringify(done.jobs)).toBe('completed');

  const generated = { ...main, source: 'generated' as const, id: done.images[0].id };
  const second = await submitGeneration(payload([generated], { roleNote: false }), { db });
  const secondView = await view(second.generationId);
  expect(secondView.jobs[0].sentPrompt).toBe(body.prompt);
  expect(secondView.inputs[0].url).toBe('/api/images/' + generated.id);
  expect((await deleteImage(new Request('http://localhost'), {params: Promise.resolve({id: generated.id})})).status).toBe(204);
  expect((await view(second.generationId)).inputs[0]).toMatchObject({ removed: true, url: null, number: 8 });
  expect(await runWorkerOnce()).toMatchObject({failed: 1});
  expect((await view(second.generationId)).jobs[0].error).toMatchObject({code: 'INPUT_IMAGE_UNAVAILABLE', inputNumber: 8});
  expect(calls).toHaveLength(1);

  db.run(sql`DELETE FROM uploads WHERE id = ${ref2.id}`);
  db.run(sql`UPDATE uploads SET storage_path=NULL,removed_at='now',removal_reason='retention_expired' WHERE id=${main.id}`);
  const history = (await view(id)).inputs;
  expect(history[0]).toMatchObject({ id: null, url: null, width: null, height: null, removed: true, role: 'reference' });
  expect(history[2]).toMatchObject({ id: main.id, url: null, width: 64, height: 128, removed: true });
  expect((await (await post(body)).json()).replayed).toBe(true);
});

it('keeps contiguous 1..N numbers from the prompt box through admission, role note, detail and errors', async () => {
  // The prompt box renumbers after a removal, so a main image in the middle arrives as 图2 of 1..3.
  const ref1 = await upload(1);
  const main = await upload(2, 'main');
  const ref3 = await upload(3);
  const { id } = await (await post(payload([ref1, main, ref3]))).json();
  const admitted = await view(id);
  expect(admitted.inputs.map((i: { number: number; role: string }) => [i.number, i.role])).toEqual([
    [1, 'reference'], [2, 'main'], [3, 'reference'],
  ]);
  expect(admitted.jobs[0].sentPrompt).toBe('第 1 张图是图2，是要修改的主图；第 2–3 张图依次是图1、图3，是参考图。\n\n画星空');
  expect(JSON.parse(job(id).requestSnapshot!).inputs).toEqual([main, ref1, ref3]);

  // A rejected input is named by the number it was sent with.
  const missing = { ...ref3, id: randomUUID() };
  const rejected = await post(payload([ref1, { ...main, role: 'reference' }, missing]));
  expect(rejected.status).toBe(400);
  expect((await rejected.json()).error.details).toMatchObject({ inputNumber: 3 });
});

it('pre-reads a generated main with missing dimensions, preserves original rows and fits each target', async () => {
  const main = await upload(1, 'main', png);
  const file = storedUpload(main.id).storagePath!;
  db.run(sql`INSERT INTO generations (id,session_id,prompt,status,created_at,updated_at) VALUES ('g','default-session','p','completed','now','now')`);
  db.run(sql`INSERT INTO generation_jobs (id,generation_id,provider,model,status,phase,created_at,updated_at)
    VALUES ('j','g','doubao',${seedream.model},'completed','terminal','now','now')`);
  db.run(sql`INSERT INTO images (id,generation_job_id,"index",content_type,storage_path,created_at)
    VALUES ('i','j',0,'image/png',${file},'now')`);
  const generated = { ...main, source: 'generated' as const, id: 'i' };
  const second = { ...seedream, model: 'doubao-seedream-5-0-pro-260628' };
  const capabilities = adapter().capabilities;
  const original = capabilities.get(second.model)!;
  capabilities.set(second.model, { ...original, supportedAspectRatios: ['1:1'] });
  try {
    const body = payload([generated], { targets: [seedream, second] });
    const { id } = await (await post(body)).json();
    const stored = getGenerationWithJobsAndImages(id, db)!;
    expect(stored.jobs.map(j => JSON.parse(j.requestSnapshot!).aspectRatio).sort()).toEqual(['16:9','1:1'].sort());
    expect((await view(id)).inputs).toHaveLength(1);
    expect(db.get(sql`SELECT width,height FROM images WHERE id='i'`)).toEqual({width:null,height:null});
    for (const explicit of [{width:128,height:128}, {aspectRatio:'1:1'}]) {
      const { generationId } = await submitGeneration(payload([generated], explicit), { db });
      expect(JSON.parse(job(generationId).requestSnapshot!).aspectRatio).toBe(explicit.aspectRatio);
    }
    // Removal during D6's asynchronous header read must invalidate this new admission.
    const pending = submitGeneration(payload([generated]), {db});
    db.run(sql`UPDATE images SET storage_path=NULL, removed_at='now', removal_reason='user_deleted' WHERE id='i'`);
    await expect(pending).rejects.toMatchObject({details:{inputNumber:1,reason:'unavailable'}});
    await fs.unlink(path.join(runtime.storage.tempDir, file));
    expect((await (await post(body)).json()).replayed).toBe(true);
    expect((await post({ ...body, clientRequestId: randomUUID() })).status).toBe(400);
  } finally { capabilities.set(second.model, original); }
});

it.each(['recheck', 'foreign key'])('rolls back the whole admission on a %s failure after D6', async failure => {
  const ref = await upload(9);
  const table = failure === 'recheck' ? 'generation_jobs' : 'generation_inputs';
  const change = failure === 'recheck' ? 'DELETE FROM uploads' : "INSERT INTO favorites VALUES ('bad','missing','now')";
  db.run(sql.raw(`CREATE TRIGGER expire_input BEFORE INSERT ON ${table} BEGIN ${change}; END`));
  const res = await post(payload([ref]));
  expect(res.status).toBe(400);
  expect((await res.json()).error.details.inputNumber).toBe(9);
  for (const table of ['generations','generation_jobs','generation_inputs']) {
    expect(db.get(sql.raw(`SELECT count(*) AS n FROM ${table}`))).toEqual({ n: 0 });
  }
  expect(storedUpload(ref.id)).toBeDefined();
});

it.each(['row', 'file', 'damaged', 'capability'])('avoids submitting when the %s changes before dispatch', async fault => {
  const ref = await upload(5);
  const { generationId } = await submitGeneration(payload([ref]), { db });
  const submit = vi.spyOn(adapter(), 'submit');
  const pathName = path.join(runtime.storage.tempDir, storedUpload(ref.id).storagePath!);
  if (fault === 'row') db.run(sql`DELETE FROM uploads`);
  if (fault === 'file') await fs.unlink(pathName);
  if (fault === 'damaged') await fs.writeFile(pathName, png.subarray(0, -1));
  if (fault === 'capability') vi.spyOn(specs, 'getModelSpec').mockReturnValue(undefined);
  expect(await runWorkerOnce()).toMatchObject({ failed: 1, unknown: 0 });
  const error = (await view(generationId)).jobs[0].error;
  expect(error.code).toBe(fault === 'capability' ? 'INVALID_REQUEST' : fault === 'damaged' ? 'INPUT_IMAGE_INVALID' : 'INPUT_IMAGE_UNAVAILABLE');
  expect(error.inputNumber).toBe(fault === 'capability' ? undefined : 5);
  expect(submit).not.toHaveBeenCalled();
});

it.each([
  ['available', false],
  ['missing', true],
] as const)('fails immediately when the provider key is removed and input files are %s', async (_case, removeFile) => {
  vi.stubEnv('MEDIA_INPUT_MAX_CONCURRENCY', '1');
  const main = await upload(1, 'main');
  const reference = await upload(2);
  const { generationId } = await submitGeneration(payload([main, reference]), { db });
  const submit = vi.spyOn(adapter(), 'submit');
  const prepare = vi.spyOn(media, 'prepareInputImages');
  if (removeFile) {
    await fs.unlink(path.join(runtime.storage.tempDir, storedUpload(reference.id).storagePath!));
  }
  vi.stubEnv('ARK_API_KEY', undefined);
  expect(getById('doubao')).toBeUndefined();

  expect(await advance(job(generationId), db)).toBe('failed');
  expect(job(generationId)).toMatchObject({ phase: 'terminal', status: 'failed' });
  expect((await view(generationId)).jobs[0].error).toMatchObject({
    code: 'PROVIDER_NOT_FOUND', retryable: false,
  });
  expect(prepare).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  const released = tryAcquire();
  expect(released).not.toBeNull();
  released?.();
});

it('skips a full semaphore before claiming, holds a slot during submit and releases on rejection', async () => {
  const ref = await upload(1);
  const { generationId } = await submitGeneration(payload([ref]), { db });
  const held: Array<() => void> = [];
  for (let slot = tryAcquire(); slot; slot = tryAcquire()) held.push(slot);
  try {
    expect(await advance(job(generationId), db)).toBe('skipped');
    expect(job(generationId)).toMatchObject({ phase: 'queued', pollLeaseUntil: null, attemptCount: 0 });
    held.pop()!();
    const submit = vi.spyOn(adapter(), 'submit').mockImplementation(async () => {
      expect(tryAcquire()).toBeNull();
      return { kind: 'failed', error: { code: 'INVALID_REQUEST', message: 'data:image/png;base64,private', retryable: false } };
    });
    expect(await advance(job(generationId), db)).toBe('failed');
    expect(submit).toHaveBeenCalledOnce();
    const released = tryAcquire();
    expect(released).toBeTypeOf('function');
    released!();
    const error = (await view(generationId)).jobs[0].error;
    expect(error.code).toBe('INVALID_REQUEST');
    expect(error.inputNumber).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('data:image');
  } finally { for (const release of held) release(); }
});

it('cancels while preparing bytes and checks the lease before submit', async () => {
  const ref = await upload(1);
  const { generationId } = await submitGeneration(payload([ref]), { db });
  const prepare = media.prepareInputImages;
  vi.spyOn(media, 'prepareInputImages').mockImplementation(async (...args) => {
    await cancelGeneration(generationId, { db });
    return prepare(...args);
  });
  const submit = vi.spyOn(adapter(), 'submit');
  await runWorkerOnce();
  expect((await view(generationId)).status).toBe('cancelled');
  expect(submit).not.toHaveBeenCalled();
});

it.each(['timeout','EIO'])('retries preparation %s to exhaustion without a provider call', async fault => {
  const ref = await upload(1);
  const { generationId } = await submitGeneration(payload([ref]), { db });
  const read = vi.spyOn(fs, 'readFile');
  if (fault === 'timeout') {
    const prepare = media.prepareInputImages;
    vi.spyOn(media, 'prepareInputImages').mockImplementation((files, limits) => prepare(files, limits, {timeoutMs: 5}));
    read.mockImplementation(() => new Promise(() => {}));
  } else {
    read.mockRejectedValue(Object.assign(new Error('private'), { code: 'EIO' }));
  }
  const submit = vi.spyOn(adapter(), 'submit');
  for (let i = 1; i <= 3; i++) {
    expect(await advance(job(generationId), db)).toBe(i === 3 ? 'failed' : 'retried');
    if (i !== 3) {
      expect(job(generationId)).toMatchObject({ phase: 'queued', attemptCount: i, pollLeaseUntil: null });
      reopen(job(generationId).id);
    }
  }
  expect((await view(generationId)).jobs[0].error.code).toBe('RETRY_EXHAUSTED');
  expect(submit).not.toHaveBeenCalled();
});

it('re-reads files on safe submit retries and keeps upstream 400 errors free of input numbers', async () => {
  const main = await upload(1, 'main');
  const { generationId } = await submitGeneration(payload([main]), { db });
  const prepare = vi.spyOn(media, 'prepareInputImages');
  const bodies: string[] = [];
  server.use(http.post(endpoint, async ({request}) => {
    bodies.push(await request.text());
    return HttpResponse.json({ error: { code: 'InvalidParameter', message: 'data:image/png;base64,private' } }, {status:400});
  }));
  const submit = vi.spyOn(adapter(), 'submit');
  submit.mockResolvedValueOnce({kind:'failed',error:{code:'TIMEOUT',retryable:true,disposition:'not_started',message:'timeout'}});
  expect(await advance(job(generationId), db)).toBe('retried');
  reopen(job(generationId).id);
  expect(await advance(job(generationId), db)).toBe('failed');
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[0][0].inputImages).toEqual(submit.mock.calls[1][0].inputImages);
  expect(bodies).toHaveLength(1);
  const error = (await view(generationId)).jobs[0].error;
  expect(error.code).toBe('INVALID_REQUEST');
  expect(error.inputNumber).toBeUndefined();
  expect(JSON.stringify(error)).not.toContain('data:image');
});

it('preserves shared uploads when a completed session is deleted and frees its unused uploads', async () => {
  const shared = await upload(1), onlyHere = await upload(2);
  db.run(sql`INSERT INTO sessions VALUES ('s2','default-project','s2','now','now')`);
  await submitGeneration(payload([shared, onlyHere]), { db });
  await submitGeneration(payload([shared], {sessionId:'s2'}), { db });
  db.run(sql`UPDATE generation_jobs SET phase='terminal',status='completed'`);
  db.run(sql`UPDATE generations SET status='completed'`);
  db.run(sql`UPDATE uploads SET created_at='2000'`);
  deleteSession('default-session');
  expect(cleanupStoredImages({retentionDays:0}).skipped).toBe(false);
  expect(storedUpload(shared.id)).toBeDefined();
  expect(storedUpload(onlyHere.id)).toBeUndefined();
});

it('rejects legacy image inputs before submit, but recovers a paid v1 handle and dispatches plain v1 jobs', async () => {
  const submit = vi.spyOn(adapter(), 'submit');
  const response = {source:'inline' as const, url:'data:image/png;base64,' + png.toString('base64'),
    width:128, height:64, contentType:'image/png', index:0};
  submit.mockResolvedValue({kind:'sync',images:[response]});
  vi.spyOn(adapter() as DoubaoProvider, 'poll').mockResolvedValue({status:'completed',images:[response]});
  for (const scenario of ['plain','empty','references','paid']) {
    const { generationId } = await submitGeneration(payload([], {mode:'text-to-image'}), {db});
    const legacy = { prompt:'p', count:1, ...(scenario === 'plain' ? {} : {referenceImages: scenario === 'empty' ? [] : ['private-reference']}) };
    db.update(generationJobs).set({
      requestSnapshotVersion:1, requestSnapshot:JSON.stringify(legacy),
      ...(scenario === 'paid' ? {phase:'polling', providerHandle:JSON.stringify({providerId:'doubao'})} : {}),
    }).where(eq(generationJobs.id,job(generationId).id)).run();
    await runWorkerOnce();
    await runWorkerOnce();
    const result = await view(generationId);
    expect(result.inputs).toEqual([]);
    expect(result.jobs[0].sentPrompt).toBeUndefined();
    if (scenario === 'references') expect(result.jobs[0].error).toMatchObject({code:'INVALID_REQUEST',retryable:false});
    else expect(result.status).toBe('completed');
  }
  expect(submit).toHaveBeenCalledTimes(2);
});

it('releases a slot if another dispatcher owns the lease', async () => {
  const ref = await upload(4);
  const { generationId } = await submitGeneration(payload([ref]), { db });
  const held: Array<() => void> = [];
  for (let release = tryAcquire(); release; release = tryAcquire()) held.push(release);
  try {
    held.pop()!();
    db.update(generationJobs).set({pollLeaseUntil:'9999'}).where(eq(generationJobs.id,job(generationId).id)).run();
    expect(await advance(job(generationId), db)).toBe('skipped');
    const slot = tryAcquire();
    expect(slot).toBeTypeOf('function');
    slot!();
  } finally { held.forEach(release => release()); }
});

it('a worker tick admits at most N simultaneous image submits while plain jobs continue', async () => {
  const ref = await upload(1);
  const capacity: Array<() => void> = [];
  for (let slot = tryAcquire(); slot; slot = tryAcquire()) capacity.push(slot);
  capacity.forEach(release => release());
  const n = capacity.length;
  for (let i = 0; i < n + 2; i++) await submitGeneration(payload([ref]), {db});
  const plain = await submitGeneration(payload([], {mode:'text-to-image'}), {db});
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const submit = vi.spyOn(adapter(), 'submit').mockImplementation(async request => {
    if (request.inputImages) await barrier;
    return {kind:'failed', error:{code:'INVALID_REQUEST',message:'fixture',retryable:false}};
  });
  const tick = runWorkerOnce();
  try {
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(n + 1));
    expect(job(plain.generationId).phase).toBe('terminal');
    expect(db.all(sql`SELECT attempt_count, poll_lease_until FROM generation_jobs WHERE phase='queued'`))
      .toEqual(Array(2).fill({attempt_count:0,poll_lease_until:null}));
  } finally { release(); await tick; }
  await runWorkerOnce();
  expect(submit).toHaveBeenCalledTimes(n + 3);
});

it.each([false, true])('dispatches the three provider wire formats (with input images: %s)', async withInputs => {
  vi.stubEnv('OPENAI_API_KEY', 'test');
  vi.stubEnv('OPENROUTER_API_KEY', 'test');
  vi.stubEnv('GEMINI_API_KEY', 'test');
  const jpeg = await sharp(png).jpeg().toBuffer();
  const refs = withInputs ? [await upload(2, 'reference', jpeg), await upload(5, 'main', png)] : [];
  const targets = [
    { provider: 'openai', model: 'gpt-image-2.6-flare' },
    { provider: 'openrouter', model: 'openai/gpt-image-2.6-flare' },
    { provider: 'google', model: 'gemini-3-pro-image' },
  ] as const;
  const bodies = new Map<string, unknown>();
  server.use(
    http.post('https://api.openai.com/v1/images/' + (withInputs ? 'edits' : 'generations'), async ({ request }) => {
      bodies.set('openai', await request.json());
      return goodResponse();
    }),
    http.post('https://openrouter.ai/api/v1/images', async ({ request }) => {
      bodies.set('openrouter', await request.json());
      return goodResponse();
    }),
    http.post(/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3-pro-image:generateContent$/, async ({ request }) => {
      bodies.set('google', await request.json());
      return HttpResponse.json({ candidates: [{ content: { parts: [
        { inlineData: { mimeType: 'image/png', data: png.toString('base64') } },
      ] } }] });
    }),
  );

  const request = payload(refs, {
    mode: withInputs ? 'image-to-image' : 'text-to-image', targets: [...targets],
    aspectRatio: '1:1', roleNote: false,
  });
  const res = await post(request);
  expect(res.status).toBe(202);
  const { id } = await res.json();
  await runWorkerOnce();
  await runWorkerOnce();
  expect((await view(id)).status).toBe('completed');

  const parts = [
    { inlineData: { mimeType: 'image/png', data: png.toString('base64') } },
    { inlineData: { mimeType: 'image/jpeg', data: jpeg.toString('base64') } },
  ];
  const urls = parts.map(({ inlineData }) => 'data:' + inlineData.mimeType + ';base64,' + inlineData.data);
  expect(bodies.get('openai')).toEqual({
    model: targets[0].model, prompt: request.prompt, n: 1, size: '1024x1024',
    ...(withInputs && { images: urls.map(url => ({ image_url: url })) }),
  });
  expect(bodies.get('openrouter')).toEqual({
    model: targets[1].model, prompt: request.prompt, aspect_ratio: '1:1',
    ...(withInputs && { input_references: urls.map(url => ({ type: 'image_url', image_url: { url } })) }),
  });
  expect(bodies.get('google')).toEqual({
    contents: [{ role: 'user', parts: [...(withInputs ? parts : []), { text: request.prompt }] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '1:1', imageSize: '1K' } },
  });
});
