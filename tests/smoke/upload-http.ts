import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { once } from 'node:events';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import sharp from 'sharp';
import { expect } from 'vitest';
import { createIntegrationRuntime } from '../helpers/integration';
import Database from 'better-sqlite3';

export async function verifyUploadHttp(standalone: string) {
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = (socket.address() as AddressInfo).port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  const runtime = createIntegrationRuntime();
  const token = randomUUID();
  const child = spawn(process.execPath, [path.join(standalone, 'server.js')], {
    cwd: standalone,
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(port), HOSTNAME: '127.0.0.1',
      USER_CONFIG_DIR: path.join(runtime.database.tempDir, 'config'),
      APP_LOG_DIR: path.join(runtime.database.tempDir, 'logs'),
      APP_AUTH_TOKEN: token, JOB_WORKER_ENABLED: 'false', NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', data => { logs += data; });
  child.stderr.on('data', data => { logs += data; });
  const closed = once(child, 'exit');
  const origin = `http://127.0.0.1:${port}`;
  const url = `${origin}/api/uploads?projectId=default-project`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' };
  try {
    await expect.poll(async () => {
      if (child.exitCode !== null) throw new Error(logs);
      return fetch(origin + '/api/health/live').then(r => r.status).catch(() => 0);
    }, { timeout: 30_000 }).toBe(200);
    expect((await fetch(url, { method: 'POST' })).status).toBe(401);
    expect((await fetch(origin + '/api/images/missing/pin', {
      method: 'POST', headers: { Authorization: headers.Authorization },
    })).status).toBe(404);
    const png = await sharp(randomBytes(2048 * 2048 * 3), {
      raw: { width: 2048, height: 2048, channels: 3 },
    }).png({ compressionLevel: 0 }).toBuffer();
    expect(png.byteLength).toBeGreaterThan(12 * 1024 ** 2);
    const accepted = await fetch(url, { method: 'POST', headers, body: new Uint8Array(png) });
    expect(accepted.status).toBe(201);
    const upload = await accepted.json();
    expect(upload).toMatchObject({ width: 2048, height: 2048, sizeBytes: png.length });
    expect((await fetch(origin + upload.url)).status).toBe(401);
    const received = await fetch(origin + upload.url, { headers });
    expect(received.headers.get('content-type')).toBe('image/png');
    const bytes = Buffer.from(await received.arrayBuffer());
    const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
    expect(bytes.length).toBe(png.length);
    expect(sha256(bytes)).toBe(sha256(png));

    // A disconnect after sending a complete small PNG still falls short of the promised length.
    const small = await sharp(png).resize(2, 2).png().toBuffer();
    await new Promise<void>((resolve, reject) => {
      const interrupted = http.request(url, {
        method: 'POST', headers: { ...headers, 'Content-Length': small.length + 32 },
      }, response => {
        response.resume();
        if ((response.statusCode ?? 0) >= 400) resolve();
        else reject(new Error(`Interrupted upload returned ${response.statusCode}`));
      });
      interrupted.on('error', error => {
        if ((error as NodeJS.ErrnoException).code === 'ECONNRESET') resolve();
        else reject(error);
      });
      interrupted.write(small, () => interrupted.destroy());
    });
    const tooLarge = new Uint8Array(26 * 1024 ** 2);
    const fixedLength = await fetch(url, { method: 'POST', headers, body: tooLarge });
    expect(fixedLength.status).toBe(413);
    const chunked: RequestInit & { duplex: 'half' } = {
      method: 'POST', headers, duplex: 'half',
      body: new ReadableStream({ start(c) {
        for (let offset = 0; offset < tooLarge.length; offset += 1024 ** 2) {
          c.enqueue(tooLarge.subarray(offset, offset + 1024 ** 2));
        }
        c.close();
      } }),
    };
    expect((await fetch(url, chunked)).status).toBe(413);
    expect((await fetch(url, { method: 'POST', headers, body: new Uint8Array(png.subarray(0, -1)) })).status).toBe(415);
    const sqlite = new Database(runtime.database.tempFile, { readonly: true });
    try {
      expect(sqlite.prepare('SELECT count(*) AS n FROM uploads').get()).toEqual({ n: 1 });
    } finally { sqlite.close(); }
    expect(fs.readdirSync(path.join(runtime.storage.tempDir, '.tmp'))).toEqual([]);
    expect(fs.readdirSync(runtime.storage.tempDir, { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith('.png'))).toHaveLength(1);
    console.info(`HTTP upload ${bytes.length} bytes, SHA-256 ${sha256(bytes)}; 26 MiB fixed/chunked both 413`);
  } finally {
    child.kill();
    await closed;
    runtime.cleanup();
  }
}
