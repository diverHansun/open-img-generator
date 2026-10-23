import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';

import { createIntegrationRuntime } from '../helpers/integration';
import { registerMswLifecycle } from '../msw/lifecycle';
import { server } from '../msw/server';

const runtime = createIntegrationRuntime();
const sqlite = new Database(runtime.database.tempFile);
sqlite.pragma('foreign_keys = ON');
const { db, getImage } = await import('../../src/lib/db');
const { localizeRemoteImages } = await import('../../src/lib/job-engine/remote-localizer');
const { addFavorite } = await import('../../src/lib/library/favorites');
const { cleanupStoredImages } = await import('../../src/lib/storage');

registerMswLifecycle();

describe('remote localization and retention', () => {
  afterAll(() => {
    sqlite.close();
    runtime.cleanup();
  });

  it('writes remote bytes to disk, then cleans old history while retaining favorites', async () => {
    const remoteUrl = 'https://cdn.fal.media/localization-result.png';
    const now = new Date().toISOString();
    for (const id of ['history', 'favorite']) {
      sqlite.prepare(`INSERT INTO generations
        (id, session_id, prompt, status, created_at, updated_at)
        VALUES (?, 'default-session', 'Retention', 'completed', ?, ?)`)
        .run(`gen-${id}`, now, now);
      sqlite.prepare(`INSERT INTO generation_jobs
        (id, generation_id, provider, model, status, created_at, updated_at)
        VALUES (?, ?, 'fal', 'fal-ai/flux/schnell', 'completed', ?, ?)`)
        .run(`job-${id}`, `gen-${id}`, now, now);
      sqlite.prepare(`INSERT INTO images
        (id, generation_job_id, "index", source_kind, remote_url, content_type, created_at)
        VALUES (?, ?, 0, 'remote', ?, 'image/png', ?)`)
        .run(id, `job-${id}`, remoteUrl, now);
    }
    const bytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...Buffer.from('localization-retention-test'),
    ]);
    let downloads = 0;
    server.use(http.get(remoteUrl, () => {
      downloads += 1;
      return new HttpResponse(bytes, { headers: { 'Content-Type': 'image/png' } });
    }));

    await expect(localizeRemoteImages({ db })).resolves.toMatchObject({ localized: 2 });
    const historyPath = path.join(runtime.storage.tempDir, getImage('history', db).storagePath!);
    const favoritePath = path.join(runtime.storage.tempDir, getImage('favorite', db).storagePath!);
    expect(fs.readFileSync(historyPath)).toEqual(Buffer.from(bytes));
    expect(fs.readFileSync(favoritePath)).toEqual(Buffer.from(bytes));
    await addFavorite('favorite', db);
    expect(downloads).toBe(2);

    sqlite.exec("UPDATE images SET created_at = '2020-01-01T00:00:00.000Z'");
    expect(cleanupStoredImages({ db, retentionDays: 1, orphanGraceMs: 0 }))
      .toMatchObject({ skipped: false, expiredImages: 1, retainedFavorites: 1, failures: 0 });
    expect(fs.existsSync(historyPath)).toBe(false);
    expect(getImage('history', db)).toMatchObject({
      storagePath: null, remoteUrl: null, removalReason: 'retention_expired',
    });
    expect(fs.readFileSync(favoritePath)).toEqual(Buffer.from(bytes));
    expect(getImage('favorite', db).removedAt).toBeNull();
    expect((await localizeRemoteImages({ db })).attempted).toBe(0);
  });
});
