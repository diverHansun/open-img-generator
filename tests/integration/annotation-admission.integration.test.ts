import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as postVideo } from '../../src/app/api/video-generations/route';
import {
  db, generationAnnotations, generationInputs, generationJobs, generations, getGenerationAnnotations,
} from '../../src/lib/db';
import { runWorkerOnce } from '../../src/lib/job-engine/worker';
import { deleteSession } from '../../src/lib/library/sessions';
import { getById } from '../../src/lib/providers';
import { makeAnnotationSet } from '../factories';
import { payload, post, seedream, upload } from '../helpers/image-inputs';
import { createIntegrationRuntime } from '../helpers/integration';
import { registerMswLifecycle } from '../msw/lifecycle';

registerMswLifecycle();
const direct = { provider: 'openai', model: 'gpt-image-2.6-sunburst' } as const;
const router = { provider: 'openrouter', model: 'openai/gpt-image-2.6-sunburst' } as const;
let runtime: ReturnType<typeof createIntegrationRuntime>;
beforeEach(() => {
  runtime = createIntegrationRuntime();
  vi.stubEnv('OPENAI_API_KEY', 'test');
  vi.stubEnv('OPENROUTER_API_KEY', 'test');
  vi.stubEnv('ARK_API_KEY', 'test');
  vi.stubEnv('JOB_WORKER_ENABLED', 'false');
});
afterEach(() => { vi.restoreAllMocks(); runtime.cleanup(); vi.unstubAllEnvs(); });

async function request() {
  return payload([await upload(3, 'main')], { targets: [direct, router], annotations: makeAnnotationSet() });
}

function expectEmptyAdmission() {
  for (const table of [generations, generationJobs, generationInputs, generationAnnotations]) {
    expect(db.select().from(table).all()).toEqual([]);
  }
}

it('SUB-1, SUB-5 atomically admits two v3 jobs, replays once, and hashes the original annotations', async () => {
  const params = await request();
  params.annotations!.items[0].comment = '  杯子\r\n变红🥤  ';
  const admitted = await post(params);
  expect(admitted.status).toBe(202);
  const { id: generationId } = await admitted.json();
  expect(db.select().from(generations).all()).toMatchObject([{ id: generationId, prompt: params.prompt }]);
  expect(db.select().from(generationInputs).all()).toMatchObject([{ generationId, number: 3, role: 'main' }]);
  expect(db.select().from(generationAnnotations).all()).toMatchObject([{ generationId, formatVersion: 1 }]);
  const persisted = getGenerationAnnotations(generationId)!;
  expect(persisted.items[0].comment).toBe('杯子 变红🥤');
  const jobs = db.select().from(generationJobs).all();
  expect(jobs).toHaveLength(2);
  expect(jobs.map(j => j.provider).sort()).toEqual(['openai', 'openrouter']);
  const note = '标注说明：第 1 张图上画了编号标记，对应的修改要求如下。\n标记 1（点）：杯子 变红🥤\n标记 2（框选区域）：去掉这行文字\n' +
    '另有红色画笔涂鸦（没有编号），笔迹标出了要修改的位置；提示词提到某种颜色时，指的就是这种颜色的笔迹。';
  for (const job of jobs) {
    expect(job.sentPrompt).toBe(`第 1 张图是图3，是要修改的主图。\n\n${params.prompt}\n\n${note}`);
    expect(job.requestSnapshotVersion).toBe(3);
    const snapshot = JSON.parse(job.requestSnapshot!);
    expect(snapshot).toMatchObject({ regionControlKind: 'markup', prompt: job.sentPrompt });
    expect(snapshot).not.toHaveProperty('annotations');
    expect(snapshot).not.toHaveProperty('regionControlData');
  }
  const replay = await post(params);
  expect(replay.status).toBe(202);
  expect(await replay.json()).toMatchObject({ replayed: true, id: generationId });
  // The normalized value is equal, but the original comment changed.
  expect((await post({ ...params, annotations: persisted })).status).toBe(409);
  expect((await post({ ...params, annotations: { version: 1, items: Array(21).fill(persisted.items[0]) } })).status).toBe(409);
  expect(db.select().from(generationAnnotations).all()).toHaveLength(1);
});

it('SUB-2..4 returns structured HTTP validation errors before admitting jobs', async () => {
  const params = await request();
  const bad = makeAnnotationSet();
  bad.items[2] = { kind: 'brush', strokeWidth: 0.01, strokes: [{ points: [0.5, -1] }] };
  const cases = [
    { patch: { targets: [direct, seedream] }, details: { field: 'annotations', reason: 'target_model_unsupported' } },
    { patch: { mode: 'text-to-image' as const }, details: { field: 'annotations', reason: 'mode_not_supported' } },
    { patch: { mode: 'text-to-video' as const }, details: { field: 'annotations', reason: 'mode_not_supported' } },
    { patch: { inputs: [] }, details: { field: 'annotations', reason: 'requires_main_image' } },
    { patch: { inputs: [await upload(4)] }, details: { field: 'annotations', reason: 'requires_main_image' } },
    { patch: { annotations: bad }, details: { annotationNumber: 3, field: 'strokes[0].points[1]', reason: 'out_of_range' } },
    {
      patch: { annotations: { version: 1 as const, items: [{ ...makeAnnotationSet().items[2], color: 'purple' as never }] } },
      details: { annotationNumber: 1, field: 'color', reason: 'unknown_color' },
    },
  ];
  for (const { patch, details } of cases) {
    const response = await post({ ...params, ...patch });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatchObject({ details, code: 'VALIDATION_ERROR' });
  }
  const response = await post(params, postVideo);
  expect(response.status).toBe(400);
  expect((await response.json()).error.details).toEqual({ field: 'annotations', reason: 'mode_not_supported' });
  expectEmptyAdmission();
});

it('rejects providerOptions image data and annotation payloads before admission', async () => {
  const params = payload([await upload(1, 'main')], { targets: [direct] });
  for (const providerOptions of [
    { markup: {} }, { nested: [{ annotations: makeAnnotationSet() }] }, { layer: makeAnnotationSet() },
    { region_control_data: {} }, { image_url: 'https://example.invalid' }, { nested: ['data:image/png;base64,private'] },
    { background: 'iVBORw0KGgoAAAANSUhEUg==' }, { raw: [255, 216, 255, 224] },
  ]) {
    const response = await post({ ...params, providerOptions });
    expect(response.status).toBe(400);
    expect((await response.json()).error.details).toEqual({ field: 'providerOptions', reason: 'reserved_image_data' });
  }
  expectEmptyAdmission();
  expect((await post({ ...params, providerOptions: { background: 'auto' } })).status).toBe(202);
});

it('SUB-6 rolls back both jobs and the parent and input rows if the annotation insert fails', async () => {
  const params = await request();
  db.run(sql`CREATE TRIGGER reject_annotations BEFORE INSERT ON generation_annotations
    BEGIN SELECT RAISE(ABORT, 'injected failure'); END`);
  const response = await post(params);
  expect(response.status).toBe(500);
  expect((await response.json()).error.code).toBe('INTERNAL_ERROR');
  expectEmptyAdmission();
});

it('SUB-7 omits the annotation row and keeps v2 for absent and empty annotations', async () => {
  const main = await upload(1, 'main');
  for (const annotations of [undefined, { version: 1, items: [] }, []]) {
    expect((await post({ ...payload([main], { targets: [direct] }), annotations })).status).toBe(202);
  }
  expect(db.select().from(generationAnnotations).all()).toEqual([]);
  const jobs = db.select().from(generationJobs).all();
  expect(jobs).toHaveLength(3);
  for (const job of jobs) {
    expect(job.requestSnapshotVersion).toBe(2);
    expect(JSON.parse(job.requestSnapshot!)).not.toHaveProperty('regionControlKind');
    expect(job.sentPrompt).not.toContain('标注说明');
  }
});

it.each([null, 'mask'])('DIS-4a rejects invalid v3 region control %s before submit', async (kind) => {
  const params = await request();
  const submit = [direct, router].map(target => vi.spyOn(getById(target.provider)!, 'submit'));
  const admitted = await post(params);
  expect(admitted.status).toBe(202);
  const { id: generationId } = await admitted.json();
  const jobs = db.select().from(generationJobs).all();
  for (const job of jobs) {
    const snapshot = JSON.parse(job.requestSnapshot!);
    if (kind === null) delete snapshot.regionControlKind;
    else snapshot.regionControlKind = kind;
    db.update(generationJobs).set({ requestSnapshot: JSON.stringify(snapshot) }).where(eq(generationJobs.id, job.id)).run();
  }
  expect((await runWorkerOnce({ db })).failed).toBe(2);
  for (const job of db.select().from(generationJobs).all()) {
    expect(job.phase).toBe('terminal');
    expect(JSON.parse(job.error!)).toMatchObject({ code: 'INTERNAL_ERROR', retryable: false });
    expect(job.error).not.toContain(params.annotations!.items[0].comment!);
  }
  submit.forEach(spy => expect(spy).not.toHaveBeenCalled());
  deleteSession(params.sessionId, db);
  expect(getGenerationAnnotations(generationId)).toBeUndefined();
});

it('distinguishes an absent annotation row from malformed persisted data without reporting its text', async () => {
  const response = await post(await request());
  expect(response.status).toBe(202);
  const { id: generationId } = await response.json();
  const privateText = '秘密 data:image/png;base64,AAAA';
  for (const [formatVersion, annotationsJson] of [
    [2, JSON.stringify(makeAnnotationSet())], [1, privateText],
    [1, '{"version":2,"items":[]}'], [1, '{"version":1,"items":[]}'],
  ] as const) {
    db.update(generationAnnotations).set({ formatVersion, annotationsJson }).run();
    expect(() => getGenerationAnnotations(generationId)).toThrowError(expect.objectContaining({
      name: 'InvalidStoredAnnotationsError', message: expect.not.stringContaining(privateText),
    }));
  }
  expect(getGenerationAnnotations('absent')).toBeUndefined();
});
