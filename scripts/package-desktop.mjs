import { spawn } from 'node:child_process';
import path from 'node:path';

import { prepareDesktopRuntime } from './prepare-desktop-runtime.mjs';

const projectRoot = path.resolve(import.meta.dirname, '..');
const windows = process.argv[2] === '--win';
if (process.platform !== (windows ? 'win32' : 'darwin')) {
  throw new Error(`Build this desktop package on ${windows ? 'Windows' : 'macOS'}`);
}
const requestedArchitectures = process.argv.slice(windows ? 3 : 2);
const architectures =
  requestedArchitectures.length > 0 ? requestedArchitectures : [process.arch];

// Launch JS entry points directly so Windows needs no shell or .cmd wrappers.
function runNode(args, environment = process.env, cwd = projectRoot) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env: environment,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${args[0]} exited with code ${code} signal ${signal}`));
    });
  });
}

await runNode([process.env.npm_execpath, 'run', 'build'], {
  ...process.env,
  DESKTOP_PACKAGE_BUILD: '1',
});
await runNode([process.env.npm_execpath, 'run', 'desktop:compile']);

for (const arch of architectures) {
  await prepareDesktopRuntime(arch);
  await runNode(
    [
      path.join(projectRoot, 'node_modules', 'electron-builder', 'cli.js'),
      '--config',
      path.join(projectRoot, 'electron-builder.config.cjs'),
      windows ? '--win' : '--mac',
      '--publish', 'never',
      `--${arch}`,
    ],
    { ...process.env, DESKTOP_TARGET_ARCH: arch },
    path.join(projectRoot, '.desktop-build'),
  );
}
