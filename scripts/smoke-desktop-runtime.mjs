import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

import { providerMetadataData } from '../src/lib/provider-config/provider-metadata-data.js';

const projectRoot = path.resolve(import.meta.dirname, '..');
const expectedVersion = JSON.parse(
  fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'),
).version;
const arch = process.argv[2] ?? process.arch;
// npm run desktop:smoke -- arm64 "/path/to/open image generator.app"
// npm run desktop:smoke -- x64 dist/desktop/win-unpacked
const windows = process.platform === 'win32';
const appPath = process.argv[3];
const temporaryRoot = fs.mkdtempSync(
  path.join(os.tmpdir(), 'open-image-generator-desktop-smoke-'),
);
const appCopy = appPath && path.join(temporaryRoot, path.basename(path.resolve(appPath)));
const runtimeRoot = appCopy
  ? path.join(appCopy, windows ? 'resources' : 'Contents/Resources', 'app-runtime')
  : path.join(projectRoot, '.desktop-runtime', arch);
const runtimeNodeModules = path.join(runtimeRoot, 'node_modules');
const runtimeEnvironmentFile = path.join(runtimeRoot, '.env.production.local');

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function run(command, args, environment, cwd = runtimeRoot) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve(output);
      else reject(new Error(`Command failed (${code}/${signal}): ${output}`));
    });
  });
}

let server;
let createdRuntimeModuleAlias = false;
let createdRuntimeEnvironmentFile = false;
try {
  let electronExecutable;
  if (appCopy && windows) {
    fs.cpSync(path.resolve(appPath), appCopy, { recursive: true });
    electronExecutable = path.join(appCopy, 'open image generator.exe');
  } else if (appCopy) {
    // An app under dist/ can resolve the checkout's dependencies even with an
    // external cwd. Stage the whole artifact as a user would install it.
    execFileSync('ditto', [path.resolve(appPath), appCopy]);
    const executable = execFileSync('plutil', [
      '-extract', 'CFBundleExecutable', 'raw', '-o', '-', path.join(appCopy, 'Contents/Info.plist'),
    ], { encoding: 'utf8' }).trim();
    electronExecutable = path.join(appCopy, 'Contents/MacOS', executable);
  } else {
    electronExecutable = process.env.DESKTOP_ELECTRON_EXECUTABLE || (await import('electron')).default;
  }
  if (!fs.existsSync(path.join(runtimeRoot, 'server.js'))) {
    throw new Error(`Prepared desktop runtime not found for ${arch}`);
  }
  if (fs.existsSync(runtimeEnvironmentFile)) {
    throw new Error(`Unexpected desktop runtime dotenv exists: ${runtimeEnvironmentFile}`);
  }
  if (!appCopy) {
    // Match the node_modules location that electron-builder creates inside the app.
    fs.symlinkSync('runtime-modules', runtimeNodeModules, windows ? 'junction' : 'dir');
    createdRuntimeModuleAlias = true;
    fs.writeFileSync(
      runtimeEnvironmentFile,
      `${providerMetadataData.map(
        (provider) => `${provider.credentialName}=desktop-dotenv-must-not-leak`,
      ).join('\n')}\n`,
    );
    createdRuntimeEnvironmentFile = true;
  }
  if (!fs.statSync(runtimeNodeModules, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Desktop runtime dependencies not found: ${runtimeNodeModules}`);
  }
  const port = await availablePort();
  const authToken = crypto.randomBytes(32).toString('base64url');
  const baseEnvironment = { ...process.env };
  for (const provider of providerMetadataData) {
    baseEnvironment[provider.credentialName] = 'desktop-smoke-must-not-leak';
  }
  const environment = {
    ...baseEnvironment,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    HOSTNAME: '127.0.0.1',
    PORT: String(port),
    DATABASE_URL: `file:${path.join(temporaryRoot, 'app.db')}`,
    LOCAL_STORAGE_DIR: path.join(temporaryRoot, 'images'),
    USER_CONFIG_DIR: path.join(temporaryRoot, 'config'),
    APP_LOG_DIR: path.join(temporaryRoot, 'logs'),
    APP_AUTH_TOKEN: authToken,
    USER_CONFIG_STORAGE_MODE: 'encrypted-file',
    USER_CONFIG_ENCRYPTION_KEY: 'desktop-smoke-master-secret',
    NEXT_TELEMETRY_DISABLED: '1',
  };
  delete environment.NODE_PATH;
  for (const provider of providerMetadataData) {
    environment[provider.credentialName] = '';
  }

  // The host prepares only the pure SVG builder. The target Electron runtime
  // must rasterize it with its own architecture-specific sharp installation.
  const svgBuilder = path.join(temporaryRoot, 'markup-svg.cjs');
  await build({
    entryPoints: [path.join(projectRoot, 'src/lib/image-edit/markup/svg.ts')],
    bundle: true, platform: 'neutral', format: 'cjs', outfile: svgBuilder,
  });
  const sharpProbe = await run(electronExecutable, [
    path.join(projectRoot, 'scripts/probe-sharp-runtime.cjs'), runtimeNodeModules, arch, svgBuilder,
  ], environment);
  console.info(sharpProbe.trim());
  await run(
    electronExecutable,
    [path.join(runtimeRoot, 'scripts', 'migrate-db.cjs')],
    environment,
  );

  server = spawn(electronExecutable, [path.join(runtimeRoot, 'server.js')], {
    cwd: runtimeRoot,
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOutput = '';
  server.stdout.on('data', (chunk) => {
    serverOutput += chunk;
  });
  server.stderr.on('data', (chunk) => {
    serverOutput += chunk;
  });

  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  let healthy = false;
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(`Desktop runtime exited early: ${serverOutput}`);
    }
    try {
      const response = await fetch(`${origin}/api/health/live`);
      if (response.ok) {
        healthy = true;
        break;
      }
    } catch {
      // Wait for the local listener.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!healthy) throw new Error(`Desktop runtime did not become healthy: ${serverOutput}`);

  const health = await fetch(`${origin}/api/health`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!health.ok) {
    throw new Error(`Authenticated health failed with ${health.status}: ${serverOutput}`);
  }
  const healthBody = await health.json();
  if (!Array.isArray(healthBody.enabledProviders) || healthBody.enabledProviders.length !== 0) {
    throw new Error(`Desktop runtime leaked Provider credentials: ${JSON.stringify(healthBody)}`);
  }

  const unauthorized = await fetch(`${origin}/api/settings`);
  if (unauthorized.status !== 401) {
    throw new Error(`Expected unauthenticated settings to return 401, got ${unauthorized.status}`);
  }
  const authorized = await fetch(`${origin}/api/settings`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!authorized.ok) {
    throw new Error(`Authenticated settings failed with ${authorized.status}`);
  }
  const body = await authorized.json();
  const serializedBody = JSON.stringify(body);
  if (
    body.app?.version !== expectedVersion
    || body.localData?.storageDirectory !== 'images/'
    || !Number.isSafeInteger(body.localData?.mediaBytes)
    || body.localData.mediaBytes < 0
    || body.webCapabilities?.canOpenDataDirectory !== false
    || serializedBody.includes(JSON.stringify(temporaryRoot).slice(1, -1))
  ) {
    throw new Error(`Unexpected desktop settings payload: ${JSON.stringify(body)}`);
  }

  console.info(`${appCopy ? 'Packaged app' : 'Desktop runtime'} smoke passed for ${arch} at ${origin}`);
} finally {
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill('SIGTERM');
    if (windows) await once(server, 'exit');
  }
  if (createdRuntimeModuleAlias) {
    fs.unlinkSync(runtimeNodeModules);
  }
  if (createdRuntimeEnvironmentFile) {
    fs.rmSync(runtimeEnvironmentFile, { force: true });
  }
  fs.rmSync(temporaryRoot, { recursive: true, force: true, maxRetries: 5 });
}
