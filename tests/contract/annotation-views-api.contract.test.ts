import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as getDetail } from '../../src/app/api/generations/[id]/route';
import { GET as listGenerations } from '../../src/app/api/generations/route';
import { GET as getExport } from '../../src/app/api/projects/[id]/export/route';
import { GET as getHistory } from '../../src/app/api/projects/[id]/history/route';
import { DELETE as deleteSession, GET as getSession } from '../../src/app/api/sessions/[id]/route';
import { db, generationAnnotations, generationJobs, generations } from '../../src/lib/db';
import { makeAnnotationSet } from '../factories';
import { payload, post, upload } from '../helpers/image-inputs';
import { createIntegrationRuntime } from '../helpers/integration';

const project = 'default-project';
const session = 'default-session';
const request = (path: string) => new Request('http://localhost/api/' + path);
const params = (id: string) => ({ params: Promise.resolve({ id }) });
let runtime: ReturnType<typeof createIntegrationRuntime>;

beforeEach(() => {
  runtime = createIntegrationRuntime();
  vi.stubEnv('OPENAI_API_KEY', 'test');
  vi.stubEnv('JOB_WORKER_ENABLED', 'false');
});
afterEach(() => { vi.restoreAllMocks(); runtime.cleanup(); vi.unstubAllEnvs(); });

async function completedEdit(annotated: boolean) {
  const annotations = makeAnnotationSet();
  annotations.items[0] = { kind: 'point', x: 0.42001, y: 0.31, comment: '  换成\r\n红色🥤 ' };
  const response = await post(payload([await upload(1, 'main')], {
    targets: [{ provider: 'openai', model: 'gpt-image-2.6-sunburst' }],
    ...(annotated ? { annotations } : {}),
  }));
  expect(response.status).toBe(202);
  const { id }: { id: string } = await response.json();
  db.update(generationJobs).set({ status: 'completed', phase: 'terminal', requestSnapshot: null })
    .where(eq(generationJobs.generationId, id)).run();
  db.update(generations).set({ status: 'completed' }).where(eq(generations.id, id)).run();
  return id;
}

it('VIEW-1 returns normalized annotations only on the annotated detail, with no annotation reads in summaries', async () => {
  const annotated = await completedEdit(true);
  const plain = await completedEdit(false);
  const expected = makeAnnotationSet();
  expected.items[0].comment = '换成 红色🥤';
  const prepare = vi.spyOn(Database.prototype, 'prepare');
  const detail = await getDetail(request('generations/' + annotated), params(annotated));
  expect(detail.status).toBe(200);
  const view = await detail.json();
  expect(view).toMatchObject({ id: annotated, status: 'completed', inputs: [{ number: 1 }] });
  expect(view.annotations).toEqual(expected);
  expect(prepare.mock.calls.flat().join(' ')).toContain('generation_annotations');
  const plainDetail = await getDetail(request('generations/' + plain), params(plain));
  expect(plainDetail.status).toBe(200);
  expect(await plainDetail.json()).not.toHaveProperty('annotations');

  prepare.mockClear();
  const list = listGenerations(request('generations?sessionId=' + session));
  const history = await getHistory(request('projects/' + project + '/history'), params(project));
  const sessionView = await getSession(request('sessions/' + session + '?include=generations'), params(session));
  for (const res of [list, history, sessionView]) expect(res.status).toBe(200);
  for (const rows of [(await list.json()).items, (await history.json()).groups[0].items, (await sessionView.json()).generations]) {
    expect(rows.map((row: { id: string }) => row.id).sort()).toEqual([annotated, plain].sort());
    for (const row of rows) {
      expect(row).not.toHaveProperty('annotations');
      expect(row).not.toHaveProperty('inputs');
    }
  }
  expect(prepare.mock.calls.flat().join(' ')).not.toContain('generation_annotations');
});

it('VIEW-2 deleting a session cascades to its stored annotations', async () => {
  const id = await completedEdit(true);
  expect(db.select().from(generationAnnotations).all()).toMatchObject([{ generationId: id }]);
  const response = await deleteSession(request('sessions/' + session), params(session));
  expect(response.status).toBe(200);
  expect(db.select().from(generationAnnotations).all()).toEqual([]);
});

it.each(['{broken-private-comment', '{"version":1,"items":[{"kind":"unknown-private-kind"}]}'])(
  'VIEW-1 / EXP-1 report corrupt stored annotations as internal errors before sending detail or ZIP',
  async annotationsJson => {
    const id = await completedEdit(true);
    db.update(generationAnnotations).set({ annotationsJson }).run();
    const detailRequest = request('generations/' + id);
    detailRequest.headers.set('x-request-id', 'corrupt-annotation-detail');
    const exportRequest = request('projects/' + project + '/export');
    exportRequest.headers.set('x-request-id', 'corrupt-annotation-export');
    const detail = await getDetail(detailRequest, params(id));
    const archive = await getExport(exportRequest, params(project));
    for (const [response, requestId] of [
      [detail, 'corrupt-annotation-detail'],
      [archive, 'corrupt-annotation-export'],
    ] as const) {
      expect(response.status).toBe(500);
      expect(response.headers.get('x-request-id')).toBe(requestId);
      const body = await response.json();
      expect(body.error).toMatchObject({
        code: 'INTERNAL_ERROR', message: 'Internal server error', retryable: false, requestId,
      });
      expect(body.error).not.toHaveProperty('details');
      expect(JSON.stringify(body)).not.toContain('private');
    }
  },
);
