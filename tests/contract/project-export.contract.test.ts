import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { GET } from '../../src/app/api/projects/[id]/export/route';
import { db, projects } from '../../src/lib/db';
import { createIntegrationRuntime } from '../helpers/integration';

it('exports a workspace with a Chinese name as a UTF-8 ZIP download', async () => {
  const runtime = createIntegrationRuntime();
  try {
    const id = 'default-project';
    db.update(projects).set({ title: '中文工作区' }).where(eq(projects.id, id)).run();
    const response = await GET(new Request(`http://localhost/api/projects/${id}/export`), {
      params: Promise.resolve({ id }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain(
      `filename*=UTF-8''${encodeURIComponent('中文工作区')}--`,
    );
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
  } finally {
    runtime.cleanup();
  }
});
