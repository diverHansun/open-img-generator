import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as storage from '../../src/lib/storage';
import { createUpload } from '../../src/lib/library/uploads';
import { POST } from '../../src/app/api/uploads/route';
import { GET } from '../../src/app/api/uploads/[id]/route';
import { DELETE as deleteProject } from '../../src/app/api/projects/[id]/route';
import { createIntegrationRuntime } from '../helpers/integration';

const url = 'http://localhost/api/uploads?projectId=default-project';
const type = 'application/octet-stream';
function post(bytes?: Uint8Array, contentType = type, endpoint = url, length?: number) {
  return POST(new Request(endpoint, {
    method: 'POST', body: bytes ? new Uint8Array(bytes) : null,
    headers: { 'Content-Type': contentType, ...(length !== undefined && { 'Content-Length': String(length) }) },
  }));
}
function read(id: string) {
  return GET(new Request(`http://localhost/api/uploads/${id}`), { params: Promise.resolve({ id }) });
}

describe('upload API and project cleanup', () => {
  let runtime: ReturnType<typeof createIntegrationRuntime>;
  let sqlite: Database.Database;
  beforeEach(() => {
    runtime = createIntegrationRuntime();
    sqlite = new Database(runtime.database.tempFile);
  });
  afterEach(() => { sqlite.close(); runtime.cleanup(); });
  const fixture = () => sharp({ create: { width: 32, height: 16, channels: 3, background: 'red' } });
  const files = () => fs.readdirSync(runtime.storage.tempDir, { recursive: true, encoding: 'utf8' })
    .filter(name => fs.statSync(path.join(runtime.storage.tempDir, name)).isFile() && !name.startsWith('.open-image-'));

  it.each(['png', 'jpeg', 'webp'] as const)('round-trips original %s bytes and reports upright dimensions', async format => {
    const bytes = await fixture().withMetadata({ orientation: 6 })[format]().toBuffer();
    const response = await post(bytes);
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(result).toMatchObject({ width: 16, height: 32, contentType: `image/${format}`, sizeBytes: bytes.length, url: `/api/uploads/${result.id}` });
    expect(sqlite.prepare('SELECT id, width, height FROM uploads').all()).toEqual([{ id: result.id, width: 16, height: 32 }]);
    const original = await read(result.id);
    expect(original.headers.get('content-type')).toBe(result.contentType);
    expect(Buffer.from(await original.arrayBuffer())).toEqual(bytes);
  });

  it.each(['jpeg', 'png', 'webp'] as const)('preserves trailing data after a complete %s', async format => {
    const image = await fixture()[format]().toBuffer();
    const bytes = Buffer.concat([image, Buffer.from('mobile photo trailer')]);
    const response = await post(bytes);
    expect(response.status).toBe(201);
    const { id, sizeBytes } = await response.json();
    expect(sizeBytes).toBe(bytes.length);
    expect(Buffer.from(await (await read(id)).arrayBuffer())).toEqual(bytes);
  });

  it('reports safe field details and rejects invalid bodies without files or rows', async () => {
    const missing = await post(undefined, type, 'http://localhost/api/uploads');
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: {
      code: 'VALIDATION_ERROR', message: 'Request validation failed', details: { field: 'projectId', reason: 'required' },
    } });
    expect((await post(undefined, type, 'http://localhost/api/uploads?projectId=absent')).status).toBe(404);
    const bytes = await fixture().png().toBuffer();
    const damaged = Buffer.from(bytes);
    damaged.fill(0, damaged.indexOf('IDAT') + 4, damaged.length - 12);
    for (const empty of [undefined, Buffer.alloc(0)]) {
      const response = await post(empty);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: {
        code: 'VALIDATION_ERROR', details: { field: 'body', reason: 'required' },
      } });
      expect((await post(empty, type, url, 1)).status).toBe(415);
    }
    const invalid = [Buffer.from('ftypheic'), Buffer.from('fake.png'),
      bytes.subarray(0, -1), damaged];
    for (const body of invalid) expect((await post(body)).status).toBe(415);
    expect((await post(bytes, 'image/png')).status).toBe(415);
    expect((await post(bytes, type, url, bytes.length + 1)).status).toBe(415);
    expect((await post(bytes, type, url, 26 * 1024 ** 2)).status).toBe(413);
    expect(sqlite.prepare('SELECT id FROM uploads').all()).toEqual([]);
    expect(files()).toEqual([]);
  });

  it('rejects oversized pixel dimensions at metadata inspection and compensates interrupted streams', async () => {
    // Only the dimensions of a tiny JPEG header change. No large pixel buffer is generated.
    const header = await fixture().jpeg().toBuffer();
    const frame = header.indexOf(Buffer.from([0xff, 0xc0]));
    expect(frame).toBeGreaterThan(0);
    header.writeUInt16BE(20_000, frame + 5);
    header.writeUInt16BE(20_000, frame + 7);
    await expect(sharp(header).metadata()).rejects.toThrow(/pixel limit/i);
    expect((await post(header)).status).toBe(415);

    let first = true;
    const stream = new ReadableStream<Uint8Array>({ pull(controller) {
      if (first) controller.enqueue(new Uint8Array([0xff, 0xd8, 0xff]));
      else controller.error(new Error('client disconnected'));
      first = false;
    } });
    const init: RequestInit & { duplex: 'half' } = { method: 'POST', headers: { 'Content-Type': type }, body: stream, duplex: 'half' };
    expect((await POST(new Request(url, init))).status).toBe(415);
    expect(files()).toEqual([]);
    expect(sqlite.prepare('SELECT id FROM uploads').all()).toEqual([]);
  });

  it('removes stored bytes on failed insert and concurrent project deletion', async () => {
    const bytes = await fixture().png().toBuffer();
    sqlite.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON uploads BEGIN SELECT RAISE(ABORT, 'failed insert'); END");
    expect((await post(bytes)).status).toBe(500);
    sqlite.exec('DROP TRIGGER fail_insert');
    const stream = new ReadableStream<Uint8Array>({ pull(c) {
      sqlite.exec("DELETE FROM sessions; DELETE FROM projects");
      c.enqueue(bytes);
      c.close();
    } });
    const init: RequestInit & { duplex: 'half' } = { method: 'POST', body: stream, duplex: 'half', headers: { 'Content-Type': type } };
    expect((await POST(new Request(url, init))).status).toBe(404);
    expect(sqlite.prepare('SELECT id FROM uploads').all()).toEqual([]);
    expect(files()).toEqual([]);
  });

  it('preserves the database error when removing the unregistered file also fails', async () => {
    const bytes = await fixture().png().toBuffer();
    sqlite.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON uploads BEGIN SELECT RAISE(ABORT, 'failed insert'); END");
    const remove = vi.spyOn(storage, 'removeStoredFile').mockImplementationOnce(() => { throw new Error('failed unlink'); });
    try {
      const request = new Request(url, {
        method: 'POST', headers: { 'Content-Type': type }, body: new Uint8Array(bytes),
      });
      await expect(createUpload('default-project', request)).rejects.toThrow('failed insert');
      expect(remove).toHaveBeenCalledOnce();
      expect(sqlite.prepare('SELECT id FROM uploads').all()).toEqual([]);
    } finally {
      remove.mockRestore();
    }
  });

  it('distinguishes missing ids, expired uploads and missing local bytes', async () => {
    expect((await read('absent')).status).toBe(404);
    const { id } = await (await post(await fixture().png().toBuffer())).json();
    fs.unlinkSync(path.join(runtime.storage.tempDir, files()[0]));
    expect((await read(id)).status).toBe(410);
    expect(sqlite.prepare('SELECT removal_reason FROM uploads').get()).toEqual({ removal_reason: 'storage_missing' });
    sqlite.exec("UPDATE uploads SET removal_reason='retention_expired'");
    expect(await (await read(id)).json()).toMatchObject({ error: { code: 'IMAGE_EXPIRED' } });
  });

  it('commits the project and upload deletes before unlinking bytes', async () => {
    await post(await fixture().jpeg().toBuffer());
    const remove = () => deleteProject(new Request('http://localhost/api/projects/default-project'), { params: Promise.resolve({ id: 'default-project' }) });
    expect((await remove()).status).toBe(409);
    expect(files()).toHaveLength(1);
    sqlite.exec('DELETE FROM sessions');
    expect((await remove()).status).toBe(204);
    expect(sqlite.prepare('SELECT id FROM uploads').all()).toEqual([]);
    expect(files()).toEqual([]);
  });
});
