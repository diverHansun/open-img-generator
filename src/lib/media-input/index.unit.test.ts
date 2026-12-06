import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ImageInputLimits } from '../providers/types';
import { toDataUrl } from '../providers/protocols/input-images';
import { prepareInputImages } from './index';

const limits: ImageInputLimits = { encoding: 'data-url', formats: ['png'], maxBytes: 100_000 };
let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'prepare-images-'));
  vi.stubEnv('LOCAL_STORAGE_DIR', root);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

it('prepares files in send order with final dimensions and an equal share of the total budget', async () => {
  const inputs = [{ number: 7, storagePath: 'main.png' }, { number: 2, storagePath: 'ref.png' }];
  const maxTotalBytes = 1601;
  for (const [i, input] of inputs.entries()) {
    const create = { width: 300 + i * 300, height: 300, channels: 3 as const, background: 'red' };
    await sharp({ create }).png().toFile(path.join(root, input.storagePath));
  }
  const result = await prepareInputImages(inputs, { ...limits, maxTotalBytes });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.kind);
  expect(result.images).toHaveLength(2);
  for (const [i, image] of result.images.entries()) {
    expect(toDataUrl(image).length).toBeLessThanOrEqual(Math.floor(maxTotalBytes / 2));
    expect(image.width / image.height).toBe(i + 1);
    expect(image.height).toBeLessThan(300);
    expect(await sharp(image.bytes).metadata()).toMatchObject({ width: image.width, height: image.height });
  }
});

it.each([
  ['ENOENT', 'unavailable'], ['ENOTDIR', 'unavailable'], ['EMFILE', 'transient'],
  ['ENFILE', 'transient'], ['EBUSY', 'transient'], ['EAGAIN', 'transient'],
  ['EIO', 'transient'], ['EPERM', 'invalid'],
])('classifies filesystem %s as %s without leaking decoder or file contents', async (code, kind) => {
  vi.spyOn(fs, 'readFile').mockRejectedValue(Object.assign(new Error('data:image/png;base64,private'), { code }));
  expect(await prepareInputImages([{ number: 5, storagePath: 'x' }], limits))
    .toEqual({ ok: false, kind, inputNumber: 5 });
});

it('returns the failing number for invalid paths, missing files or corrupted file contents', async () => {
  await fs.writeFile(path.join(root, 'bad.png'), 'data:image/png;base64,private');
  for (const [storagePath, kind] of [['../escape', 'invalid'], ['bad.png', 'invalid'], ['missing.png', 'unavailable']]) {
    expect(await prepareInputImages([{ number: 8, storagePath }], limits))
      .toEqual({ ok: false, kind, inputNumber: 8 });
  }
});

it('returns a transient failure at the deadline even when the current read stalls', async () => {
  const read = vi.spyOn(fs, 'readFile').mockImplementation(() => new Promise(() => {}));
  const inputs = [{ number: 8, storagePath: 'first' }, { number: 3, storagePath: 'second' }];
  expect(await prepareInputImages(inputs, limits, { timeoutMs: 10 }))
    .toEqual({ ok: false, kind: 'transient', inputNumber: 8 });
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][1]).toMatchObject({ signal: { aborted: true } });
});
