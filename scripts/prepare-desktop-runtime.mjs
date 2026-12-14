import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { rebuild } from '@electron/rebuild';

const projectRoot = path.resolve(import.meta.dirname, '..');
const electronVersion = JSON.parse(
  fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'),
).devDependencies.electron;

function copyDirectoryIfPresent(source, destination) {
  if (!fs.existsSync(source)) return;
  fs.cpSync(source, destination, { recursive: true });
}

function prepareSharp(runtimeModules, arch) {
  const installed = path.join(projectRoot, 'node_modules');
  const manifest = JSON.parse(fs.readFileSync(path.join(installed, 'sharp/package.json'), 'utf8'));
  // Windows ships libvips DLLs alongside the sharp binding.
  const nativePackages = process.platform === 'win32'
    ? ['@img/sharp-win32-x64']
    : [`@img/sharp-darwin-${arch}`, `@img/sharp-libvips-darwin-${arch}`];

  // Replace Next's partial trace with the locked JS packages, including @img/colour.
  fs.rmSync(path.join(runtimeModules, '@img'), { recursive: true, force: true });
  for (const name of ['sharp', ...Object.keys(manifest.dependencies)]) {
    fs.cpSync(path.join(installed, name), path.join(runtimeModules, name), { recursive: true });
  }

  let temporary;
  try {
    let source = installed;
    if (arch !== process.arch) {
      temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'sharp-darwin-'));
      // npm applies --cpu to optional binaries. Copy both below to fail if
      // npm skipped either package.
      const optionalDependencies = Object.fromEntries(
        nativePackages.map(name => [name, manifest.optionalDependencies[name]]),
      );
      fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({ private: true, optionalDependencies }));
      execFileSync('npm', [
        'install', '--prefix', temporary, '--os=darwin', `--cpu=${arch}`,
        '--include=optional', '--ignore-scripts', '--no-package-lock', '--no-audit', '--no-fund',
      ], { cwd: temporary, stdio: 'inherit' });
      source = path.join(temporary, 'node_modules');
    }
    for (const name of nativePackages) {
      fs.cpSync(path.join(source, name), path.join(runtimeModules, name), { recursive: true });
    }
  } finally {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
  }
}

export async function prepareDesktopRuntime(arch) {
  const windows = process.platform === 'win32';
  const architectures = windows ? ['x64'] : ['arm64', 'x64'];
  if (!architectures.includes(arch) || (windows && arch !== process.arch)) {
    throw new Error(`Unsupported desktop target: ${process.platform}/${arch}`);
  }
  const standaloneDirectory = path.join(
    projectRoot,
    '.next-build',
    'standalone',
  );
  if (!fs.existsSync(path.join(standaloneDirectory, 'server.js'))) {
    throw new Error('Next standalone output is missing; run npm run build first');
  }

  const runtimeDirectory = path.join(projectRoot, '.desktop-runtime', arch);
  fs.rmSync(runtimeDirectory, { recursive: true, force: true });
  fs.mkdirSync(runtimeDirectory, { recursive: true });
  fs.cpSync(standaloneDirectory, runtimeDirectory, { recursive: true });
  copyDirectoryIfPresent(
    path.join(projectRoot, '.next-build', 'static'),
    path.join(runtimeDirectory, '.next-build', 'static'),
  );
  copyDirectoryIfPresent(
    path.join(projectRoot, 'public'),
    path.join(runtimeDirectory, 'public'),
  );
  fs.mkdirSync(path.join(runtimeDirectory, 'scripts'), { recursive: true });
  fs.copyFileSync(
    path.join(projectRoot, '.desktop-build', 'migrate-db.cjs'),
    path.join(runtimeDirectory, 'scripts', 'migrate-db.cjs'),
  );
  const manifestDestination = path.join(
    runtimeDirectory,
    'src',
    'lib',
    'db',
    'schema-manifest.json',
  );
  fs.mkdirSync(path.dirname(manifestDestination), { recursive: true });
  fs.copyFileSync(
    path.join(projectRoot, 'src', 'lib', 'db', 'schema-manifest.json'),
    manifestDestination,
  );

  // Next output tracing keeps the already-built native binary but omits the
  // binding sources. Replace that traced package with the complete dependency
  // before rebuilding it for Electron's Node ABI.
  const runtimeSqlite = path.join(
    runtimeDirectory,
    'node_modules',
    'better-sqlite3',
  );
  fs.rmSync(runtimeSqlite, { recursive: true, force: true });
  fs.cpSync(
    path.join(projectRoot, 'node_modules', 'better-sqlite3'),
    runtimeSqlite,
    { recursive: true },
  );

  await rebuild({
    buildPath: runtimeDirectory,
    electronVersion,
    arch,
    onlyModules: ['better-sqlite3'],
    force: true,
  });
  prepareSharp(path.join(runtimeDirectory, 'node_modules'), arch);
  fs.renameSync(
    path.join(runtimeDirectory, 'node_modules'),
    path.join(runtimeDirectory, 'runtime-modules'),
  );
  return runtimeDirectory;
}

if (process.argv[1] === import.meta.filename) {
  await prepareDesktopRuntime(process.argv[2] ?? process.arch);
}
