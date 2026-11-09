/**
 * Opt-in, billable acceptance: one real image per configured provider. Run
 * after npm run build. ACCEPT_PROVIDERS=openai,xai limits the run.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import nextEnv from '@next/env';
import Database from 'better-sqlite3';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
nextEnv.loadEnvConfig(root, false);
const only = new Set((process.env.ACCEPT_PROVIDERS ?? '').split(',').map((id) => id.trim()).filter(Boolean));
const targets = [
  // `low` keeps the billable GPT Image check cheap; it still exercises quality.
  { provider: 'openai', model: 'gpt-image-2.6-flare', quality: 'low', configured: Boolean(process.env.OPENAI_API_KEY) },
  { provider: 'xai', model: 'grok-imagine-image-2.0', configured: Boolean(process.env.XAI_API_KEY) },
  { provider: 'google', model: 'gemini-3.1-flash-image', configured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_STUDIO_API_KEY) },
  { provider: 'qwen', model: 'z-image-turbo', configured: Boolean(process.env.DASHSCOPE_API_KEY) },
  { provider: 'qwen', model: 'qwen-image-2.0', configured: Boolean(process.env.DASHSCOPE_API_KEY) },
].filter(({ provider, configured }) => {
  if (only.size > 0 && !only.has(provider)) return false;
  if (!configured) console.log(`SKIP: ${provider} credential is not configured`);
  return configured;
}).map(({ provider, model, quality }) => ({ provider, model, quality }));
if (targets.length === 0) process.exit(0);

const output = path.join(root, 'data', 'provider-acceptance', randomUUID());
fs.mkdirSync(output, { recursive: true, mode: 0o700 });
const listener = net.createServer();
await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const token = randomUUID();
const environment = {
  ...process.env,
  NODE_ENV: 'production',
  APP_DESKTOP_RUNTIME: '',
  APP_AUTH_TOKEN: token,
  DATABASE_URL: `file:${path.join(output, 'app.db')}`,
  LOCAL_STORAGE_DIR: path.join(output, 'images'),
  USER_CONFIG_DIR: path.join(output, 'config'),
  APP_LOG_DIR: path.join(output, 'logs'),
  JOB_WORKER_ENABLED: 'false',
  NEXT_TELEMETRY_DISABLED: '1',
};
const log = fs.openSync(path.join(output, 'server.log'), 'a', 0o600);
const migration = spawnSync(process.execPath, ['scripts/migrate-db.mjs', '--mode=production'], {
  cwd: root, env: environment, stdio: ['ignore', log, log],
});
assert.equal(migration.status, 0, 'Isolated database migration failed; see server.log');
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: root, env: environment, stdio: ['ignore', log, log],
});
const report = { startedAt: new Date().toISOString(), output, results: [] };
let sqlite;
async function request(url, body) {
  const response = await fetch(`${origin}${url}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(200_000),
  });
  assert.ok(response.ok, `${url}: HTTP ${response.status}`);
  return response;
}
try {
  let ready = false;
  for (let i = 0; i < 120; i += 1) {
    if (server.exitCode !== null) throw new Error('Acceptance server exited; see server.log');
    try {
      await request('/api/health/live');
      ready = true;
      break;
    } catch { await delay(500); }
  }
  assert.ok(ready, 'Acceptance server did not become ready');
  sqlite = new Database(path.join(output, 'app.db'), { readonly: true });
  const project = await (await request('/api/projects', { title: 'Provider live acceptance' })).json();
  const session = await (await request(`/api/projects/${project.id}/sessions`, { title: 'Live providers' })).json();
  for (const { quality, ...target } of targets) {
    const started = Date.now();
    const result = { ...target, status: 'failed' };
    report.results.push(result);
    try {
      console.log(`Generating one image with ${target.provider} / ${target.model}`);
      const admitted = await (await request('/api/generations', {
        clientRequestId: randomUUID(), sessionId: session.id,
        targets: [target], count: 1, aspectRatio: '1:1', ...(quality ? { quality } : {}),
        prompt: 'A small blue ceramic teapot on a plain cream tabletop, soft studio lighting, no text.',
      })).json();
      result.generationId = admitted.id;
      let detail;
      const deadline = Date.now() + 240_000;
      do {
        detail = await (await request(`/api/generations/${admitted.id}`)).json();
        if (['completed', 'failed', 'partial', 'canceled'].includes(detail.status)) break;
        await delay(500);
      } while (Date.now() < deadline);
      if (detail.status !== 'completed') {
        result.jobs = detail.jobs?.map(({ provider, model, status, error }) => ({ provider, model, status, error }));
      }
      assert.equal(detail.status, 'completed', 'Generation did not complete');
      assert.equal(detail.images.length, 1);
      const image = detail.images[0];
      const row = sqlite.prepare('SELECT * FROM images WHERE id = ?').get(image.id);
      let bytes;
      if (row.source_kind === 'remote') {
        // Remote-delivery providers keep a signed CDN reference until the user
        // favorites the image; the API redirects to that declared host.
        assert.ok(row.remote_url);
        assert.equal(row.storage_path, null);
        const redirect = await fetch(`${origin}/api/images/${image.id}`, {
          headers: { Authorization: `Bearer ${token}` },
          redirect: 'manual',
          signal: AbortSignal.timeout(30_000),
        });
        assert.equal(redirect.status, 302);
        const location = new URL(redirect.headers.get('location') ?? '');
        assert.equal(location.protocol, 'https:');
        // Fetch like an <img> would: no app headers, which signed CDN URLs reject.
        const cdn = await fetch(location, { signal: AbortSignal.timeout(60_000) });
        assert.ok(cdn.ok, `CDN download: HTTP ${cdn.status}`);
        bytes = Buffer.from(await cdn.arrayBuffer());
      } else {
        assert.equal(row.source_kind, 'managed');
        assert.equal(row.remote_url, null);
        assert.ok(row.storage_path);
        const imagePath = path.resolve(environment.LOCAL_STORAGE_DIR, row.storage_path);
        assert.ok(imagePath.startsWith(`${environment.LOCAL_STORAGE_DIR}${path.sep}`));
        bytes = fs.readFileSync(imagePath);
        for (const endpoint of [`/api/images/${image.id}`, `/api/images/${image.id}/download`]) {
          const response = await request(endpoint);
          assert.equal(response.headers.get('content-type')?.split(';')[0], row.content_type);
          assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
        }
        assert.equal(bytes.length, row.size_bytes);
        result.imagePath = imagePath;
      }
      const metadata = await sharp(bytes).metadata();
      assert.ok(metadata.width > 0 && metadata.height > 0);
      Object.assign(result, {
        status: 'passed', imageId: image.id, delivery: row.source_kind, bytes: bytes.length,
        width: metadata.width, height: metadata.height,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
      console.log(`${target.provider}: passed, ${metadata.width}x${metadata.height}, ${bytes.length} bytes`);
    } catch (error) {
      result.error = error instanceof Error ? error.message : 'Acceptance failed';
      console.error(`${target.provider}: ${result.error}`);
      process.exitCode = 1;
    } finally {
      result.durationMs = Date.now() - started;
    }
  }
} finally {
  sqlite?.close();
  server.kill('SIGTERM');
  await Promise.race([new Promise((resolve) => server.once('exit', resolve)), delay(5000)]);
  if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
  fs.closeSync(log);
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  console.log(`Acceptance report: ${path.join(output, 'report.json')}`);
}
