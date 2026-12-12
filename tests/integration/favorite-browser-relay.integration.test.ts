import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';

import { createIntegrationRuntime } from '../helpers/integration';
import { registerMswLifecycle } from '../msw/lifecycle';
import { createApiClient } from '../../src/lib/web-client/api-client';
import { insertGenerationInput } from '../../src/lib/db/queries/generation-inputs';
import { server } from '../msw/server';

const runtime = createIntegrationRuntime();
const sqlite = new Database(runtime.database.tempFile);
sqlite.pragma('foreign_keys = ON');

const { POST: postFavorite } = await import('../../src/app/api/favorites/route');
const { POST: postPin } = await import('../../src/app/api/images/[id]/pin/route');
const { db } = await import('../../src/lib/db');
const { listFavorites } = await import('../../src/lib/library');

registerMswLifecycle();

describe('favorite browser relay integration', () => {
  afterAll(() => {
    sqlite.close();
    runtime.cleanup();
  });

  it('returns 410 without fetching a stale remote URL for a removed managed image', async () => {
    // Model an inconsistent historical row that current CHECK constraints prevent writing.
    sqlite.exec(`
      INSERT INTO generations(id,session_id,prompt,status,created_at,updated_at)
        VALUES ('deleted-g','default-session','pin','completed','now','now');
      INSERT INTO generation_jobs(id,generation_id,provider,model,status,created_at,updated_at)
        VALUES ('deleted-j','deleted-g','fal','model','completed','now','now');
    `);
    sqlite.pragma('ignore_check_constraints = ON');
    try {
      sqlite.exec(`INSERT INTO images(id,generation_job_id,"index",source_kind,remote_url,removed_at,removal_reason,content_type,created_at)
        VALUES ('deleted-i','deleted-j',0,'managed','https://v3.fal.media/deleted.png','now','user_deleted','image/png','now')`);
    } finally {
      sqlite.pragma('ignore_check_constraints = OFF');
    }
    const remoteFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected remote download'));
    try {
      const response = await postPin(new Request('http://localhost/api/images/deleted-i/pin', { method: 'POST' }),
        { params: Promise.resolve({ id: 'deleted-i' }) });
      expect(response.status).toBe(410);
      expect(await response.json()).toMatchObject({ error: { code: 'IMAGE_DELETED' } });
      expect(remoteFetch).not.toHaveBeenCalled();
    } finally {
      remoteFetch.mockRestore();
    }
  });

  it('pins from the server or browser without creating favorites and is idempotent', async () => {
    const bytes = await sharp({ create: { width: 8, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
    sqlite.exec(`
      INSERT INTO generations(id,session_id,prompt,status,created_at,updated_at)
        VALUES ('pin-g','default-session','pin','completed','now','now');
      INSERT INTO generation_jobs(id,generation_id,provider,model,status,created_at,updated_at)
        VALUES ('pin-j','pin-g','fal','model','completed','now','now');
    `);
    for (const [index, mode] of ['server','relay'].entries()) {
      const id = 'pin-' + mode;
      const cdn = 'https://v3.fal.media/' + id + '.png';
      sqlite.prepare(`INSERT INTO images(id,generation_job_id,"index",source_kind,remote_url,content_type,created_at)
        VALUES (?,'pin-j',?,'remote',?,'image/png','now')`).run(id, index, cdn);
      server.use(http.get(cdn, () => mode === 'server'
        ? new HttpResponse(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/png' } })
        : new HttpResponse(null, { status: 503 })));
      const endpoint = `http://localhost/api/images/${id}/pin`;
      const params = { params: Promise.resolve({ id }) };
      if (mode === 'server') {
        expect((await postPin(new Request(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }), params)).status).toBe(204);
      } else {
        const calls: string[] = [];
        const api = createApiClient(async (url, init) => {
          calls.push(String(url));
          if (!init?.method) return new Response(new Uint8Array(bytes));
          return postPin(new Request(endpoint, init), params);
        });
        await api.pinImage(id);
        expect(calls).toEqual([`/api/images/${id}/pin`, `/api/images/${id}`, `/api/images/${id}/pin`]);
      }
      expect((await postPin(new Request(endpoint, { method: 'POST' }), params)).status).toBe(200);
      const row = sqlite.prepare('SELECT id,source_kind,storage_path FROM images WHERE id=?').get(id) as
        { id: string; source_kind: string; storage_path: string };
      expect(row).toMatchObject({ id, source_kind: 'managed' });
      expect(fs.readFileSync(path.join(runtime.storage.tempDir, row.storage_path))).toEqual(bytes);
      insertGenerationInput({ generationId: 'pin-g', source: 'generated', id, role: 'reference', number: index + 1 }, db);
    }
    expect(listFavorites({}, db).items).toEqual([]);
    expect(fs.readdirSync(runtime.storage.tempDir, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.png'))).toHaveLength(2);
  });

  it('fails the server download, accepts browser bytes, then retries as a managed favorite', async () => {
    const remoteUrl = 'https://v3.fal.media/relay-result.png';
    sqlite.exec(`
      INSERT INTO generations
        (id, session_id, prompt, status, media_kind, created_at, updated_at)
      VALUES
        ('relay-generation', 'default-session', 'Relay', 'completed', 'image', 'now', 'now');
      INSERT INTO generation_jobs
        (id, generation_id, provider, model, status, phase, created_at, updated_at)
      VALUES
        ('relay-job', 'relay-generation', 'fal', 'model', 'completed', 'terminal', 'now', 'now');
      INSERT INTO images
        (id, generation_job_id, "index", source_kind, remote_url, content_type, created_at)
      VALUES
        ('relay-image', 'relay-job', 0, 'remote', '${remoteUrl}', 'image/png', 'now');
    `);
    server.use(http.get(remoteUrl, () => new HttpResponse(null, { status: 503 })));

    const firstFavorite = await postFavorite(new Request('http://localhost/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageId: 'relay-image' }),
    }));
    expect(firstFavorite.status).toBe(503);
    expect(listFavorites({}, db).items).toEqual([]);

    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...Buffer.from('browser-relayed-image'),
    ]);
    const pin = await postPin(new Request('http://localhost/api/images/relay-image/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: pngBytes,
    }), { params: Promise.resolve({ id: 'relay-image' }) });
    expect(pin.status).toBe(204);

    const retriedFavorite = await postFavorite(new Request('http://localhost/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageId: 'relay-image' }),
    }));
    expect(retriedFavorite.status).toBe(200);
    await expect(retriedFavorite.json()).resolves.toMatchObject({
      imageId: 'relay-image',
      delivery: 'managed',
      availability: 'available',
    });
    expect(listFavorites({}, db).items).toHaveLength(1);
  });
});
