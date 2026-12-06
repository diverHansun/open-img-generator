import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('VAL-7 bundles and imports the contracts in a browser context without Node or server dependencies', async () => {
  for (const file of ['contract.ts', 'style.ts']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const { fileName } of ts.preProcessFile(source).importedFiles) {
      expect(isBuiltin(fileName) || /^(sharp|server-only)(\/|$)/.test(fileName)).toBe(false);
    }
  }
  const result = await build({
    stdin: { contents: `export * from './src/lib/image-edit/contract'; export * from './src/lib/image-edit/style';`, resolveDir: process.cwd() },
    bundle: true, platform: 'browser', format: 'iife', globalName: 'contracts', write: false,
    plugins: [{
      name: 'reject-server-imports',
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path }) => {
          if (isBuiltin(path) || /^(sharp|server-only)(\/|$)/.test(path)) throw Error(path);
          return undefined;
        });
      },
    }],
  });
  const contracts = runInNewContext(result.outputFiles[0].text + ';contracts');
  expect(contracts.ANNOTATION_FORMAT_VERSION).toBe(1);
  expect(contracts.DIGIT_PATHS).toHaveLength(10);
  for (const file of ['index.ts', 'markup/render.ts']) {
    expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toMatch(/^import 'server-only'/);
  }
});
