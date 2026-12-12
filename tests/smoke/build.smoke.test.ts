import { randomUUID } from 'node:crypto';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { verifyUploadHttp } from './upload-http';

describe('build smoke', () => {
  it('builds and serves authenticated uploads through Next middleware', async () => {
    const projectRoot = path.resolve(__dirname, '../..');
    const distDirName = `.next-smoke-${randomUUID()}`;
    const distDir = path.join(projectRoot, distDirName);
    const tsconfigPath = path.join(projectRoot, 'tsconfig.json');
    const originalTsconfig = fs.readFileSync(tsconfigPath, 'utf8');
    try {
      execSync('npm run build', {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          NEXT_SMOKE_DIST_DIR: distDirName,
        },
        timeout: 120_000,
      });
      await verifyUploadHttp(path.join(distDir, 'standalone'));
    } finally {
      fs.rmSync(distDir, { recursive: true, force: true });
      fs.writeFileSync(tsconfigPath, originalTsconfig);
    }
  }, 180_000);
});
