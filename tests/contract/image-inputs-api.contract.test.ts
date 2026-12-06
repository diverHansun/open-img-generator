import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '../../src/lib/db';
import { POST as video } from '../../src/app/api/video-generations/route';
import { createIntegrationRuntime } from '../helpers/integration';
import { payload, post, seedream, upload } from '../helpers/image-inputs';

let runtime: ReturnType<typeof createIntegrationRuntime>;
beforeEach(() => {
  runtime = createIntegrationRuntime();
  vi.stubEnv('ARK_API_KEY', 'test');
  vi.stubEnv('JOB_WORKER_ENABLED', 'false');
});
afterEach(() => { runtime.cleanup(); vi.unstubAllEnvs(); });

it('returns structured 400s before admitting any invalid image, text or video request', async () => {
  const main = await upload(3, 'main');
  const ref = await upload(7);
  const base = payload([main]);
  const cases: Array<[Record<string, unknown>, string, number?]> = [
    [{ inputs: [] }, 'inputs'], [{ inputs: undefined }, 'inputs'], [{ inputs: null }, 'inputs'],
    [{ mode: undefined }, 'inputs'], [{ mode: 'text-to-image' }, 'inputs'], [{ mode: 'text-to-video' }, 'inputs'],
    [{ inputs: [main, { ...ref, role: 'main' }] }, 'role', 7],
    [{ inputs: [{ ...main, number: -1 }] }, 'number'], [{ inputs: [{ ...main, number: 1.1 }] }, 'number'],
    [{ inputs: [main, { ...ref, number: 3 }] }, 'number', 3], [{ inputs: [main, { ...main, number: 5, role: 'reference' }] }, 'id', 5],
    [{ inputs: [{ ...main, role: 'bad' }] }, 'role', 3], [{ inputs: [{ ...main, source: 'remote' }] }, 'source', 3],
    [{ inputs: [{ ...main, id: 'missing' }] }, 'inputs', 3],
    [{ roleNote: 1 }, 'roleNote'], [{ roleNote: null }, 'roleNote'],
    [{ referenceImages: [] }, 'referenceImages'], [{ referenceImages: ['private'] }, 'referenceImages'],
    [{ annotations: [{}] }, 'annotations'], [{ annotations: null }, 'annotations'], [{ annotations: {} }, 'annotations'],
    [{ targets: [{ provider: 'doubao', model: 'doubao-seedance-2-0-260128' }] }, 'targets'],
    [{ inputs: Array.from({ length: 15 }, (_, i) => ({ ...ref, number: i+1, id: String(i) })) }, 'inputs'],
    [{ count: 2 }, 'count'],
  ];
  for (const [patch, field, number] of cases) {
    const res = await post({ ...base, ...patch });
    expect(res.status, JSON.stringify(patch)).toBe(400);
    const { error } = await res.json();
    expect(error).toMatchObject({ code: 'VALIDATION_ERROR', requestId: 'image-input-test', details: { field } });
    if (number) expect(error.details.inputNumber).toBe(number);
    if (field === 'referenceImages') expect(error.details.reason).toBe('deprecated_use_inputs');
    if (field === 'annotations') expect(error.details.reason).toBe('annotations_not_supported_yet');
  }
  const res = await post(base, video);
  expect(res.status).toBe(400);
  expect((await res.json()).error.details.field).toBe('inputs');
  expect(db.get(sql`SELECT count(*) AS n FROM generations`)).toEqual({ n: 0 });
  expect(db.get(sql`SELECT count(*) AS n FROM generation_jobs`)).toEqual({ n: 0 });
});

it('rejects cross-project, removed and remote-only sources by number', async () => {
  const ref = await upload(7);
  db.run(sql`INSERT INTO projects VALUES ('other','p','now','now')`);
  db.run(sql`UPDATE uploads SET project_id='other'`);
  const wrongProject = await post(payload([ref]));
  expect(wrongProject.status).toBe(400);
  db.run(sql`UPDATE uploads SET project_id='default-project', storage_path=NULL, removed_at='now', removal_reason='storage_missing'`);
  const removed = await post(payload([ref]));
  expect(removed.status).toBe(400);
  db.run(sql`INSERT INTO generations (id, session_id, prompt, status, created_at, updated_at)
    VALUES ('g','default-session','p','completed','now','now')`);
  db.run(sql`INSERT INTO generation_jobs (id,generation_id,provider,model,status,created_at,updated_at)
    VALUES ('j','g','doubao',${seedream.model},'completed','now','now')`);
  db.run(sql`INSERT INTO images (id,generation_job_id,"index",content_type,source_kind,remote_url,created_at)
    VALUES ('remote','j',0,'image/png','remote','https://example.com/img','now')`);
  const remote = await post(payload([{ ...ref, source: 'generated', id: 'remote' }]));
  expect(remote.status).toBe(400);
  for (const res of [wrongProject, removed, remote]) {
    expect((await res.json()).error.details).toEqual({ inputNumber: 7, field: 'inputs', reason: 'unavailable' });
  }
});
