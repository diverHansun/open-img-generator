import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { selectInstaller } from './release';
import { createUpdater } from './updates';

const mock = vi.hoisted(() => ({
  root: '', fetch: vi.fn(), open: vi.fn(), quit: vi.fn(), download: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getPath: () => mock.root, getVersion: () => '0.2.9', isPackaged: true, quit: mock.quit },
  net: { fetch: mock.fetch },
  shell: { openPath: mock.open },
}));
vi.mock('./download-installer', () => ({ downloadInstaller: mock.download }));

const content = 'example installer';
const digest = 'sha256:' + createHash('sha256').update(content).digest('hex');
const release = {
  tag_name: 'v0.2.10', draft: false, prerelease: false,
  assets: ['arm64.dmg', 'x64.dmg', 'win-x64-setup.exe'].map(suffix => ({
    name: 'open-img-generator-0.2.10-' + suffix, size: content.length, digest,
  })),
};

beforeEach(async () => {
  mock.root = await fs.mkdtemp(path.join(os.tmpdir(), 'desktop-update-'));
  mock.fetch.mockResolvedValue({ ok: true, json: async () => release });
  mock.download.mockImplementation(async (_, file, progress) => {
    await fs.writeFile(file, content);
    progress(content.length);
  });
  mock.open.mockResolvedValue('');
});
afterEach(async () => {
  vi.clearAllMocks();
  await fs.rm(mock.root, { recursive: true, force: true });
});

it.each([
  ['win32', 'x64', 'win-x64-setup.exe'],
  ['darwin', 'arm64', 'arm64.dmg'],
  ['darwin', 'x64', 'x64.dmg'],
])('selects only the matching %s %s installer', (platform, arch, suffix) => {
  expect(selectInstaller(release, '0.2.9', platform, arch)).toMatchObject({
    url: 'https://github.com/diverHansun/open-img-generator/releases/download/v0.2.10/open-img-generator-0.2.10-' + suffix,
  });
});

it('rejects missing digests, downgrades, previews and unsupported targets', () => {
  const select = (changes = {}, version = '0.2.9') =>
    selectInstaller({ ...release, ...changes }, version, 'darwin', 'arm64');
  expect(select({}, '0.3.0')).toBe('current');
  expect(select({}, '0.2.10')).toBe('current');
  expect(select({ prerelease: true })).toBe('unavailable');
  expect(select({ assets: [] })).toBe('unavailable');
  expect(selectInstaller(release, '0.2.9', 'win32', 'arm64')).toBe('unavailable');
  expect(() => select({ assets: [{ ...release.assets[0], digest: null }] })).toThrow();
  expect(() => select({ tag_name: 'v../bad' })).toThrow();
});

const desktop = process.platform === 'darwin' || (process.platform === 'win32' && process.arch === 'x64');
it.runIf(desktop)('checks quietly, remembers skips, downloads once and waits for explicit installation', async () => {
  const first = createUpdater(vi.fn(), vi.fn());
  await first.run('startup');
  expect(first.status()).toMatchObject({ phase: 'available', visible: false, skipped: false });
  await first.run('skip');
  const updater = createUpdater(vi.fn(), vi.fn());
  await updater.run('startup');
  expect(updater.status().skipped).toBe(true);
  await updater.run('check');
  expect(updater.status().visible).toBe(true);
  await updater.run('install');
  expect(mock.open).not.toHaveBeenCalled();
  await Promise.all([updater.run('download'), updater.run('download')]);
  expect(mock.download).toHaveBeenCalledTimes(1);
  expect(updater.status()).toMatchObject({ phase: 'ready', received: content.length });
  expect(mock.quit).not.toHaveBeenCalled();
  await updater.run('install');
  expect(mock.open).toHaveBeenCalledWith(mock.download.mock.calls[0][1]);
  expect(mock.quit).toHaveBeenCalledOnce();
});

it.runIf(desktop)('deletes a modified installer and keeps the app running', async () => {
  const updater = createUpdater(vi.fn(), vi.fn());
  await updater.run('check');
  await updater.run('download');
  const file = mock.download.mock.calls[0][1];
  await fs.writeFile(file, content.toUpperCase());
  await updater.run('install');
  expect(updater.status().phase).toBe('invalid');
  await expect(fs.stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.quit).not.toHaveBeenCalled();
});

it.runIf(desktop)('keeps startup failures quiet and retries a manual check', async () => {
  mock.fetch.mockRejectedValueOnce(new Error('offline'));
  const updater = createUpdater(vi.fn(), vi.fn());
  await updater.run('startup');
  expect(updater.status()).toMatchObject({ phase: 'failed', visible: false });
  await updater.run('check');
  expect(updater.status()).toMatchObject({ phase: 'available', visible: true });
});

it.runIf(desktop)('stays open if the OS rejects the installer and reuses the verified file', async () => {
  const updater = createUpdater(vi.fn(), vi.fn());
  await updater.run('check');
  await updater.run('download');
  mock.open.mockResolvedValueOnce('Access denied');
  await updater.run('install');
  expect(updater.status().phase).toBe('failed');
  expect(mock.quit).not.toHaveBeenCalled();
  await updater.run('check');
  await updater.run('download');
  expect(mock.download).toHaveBeenCalledOnce();
  expect(updater.status().phase).toBe('ready');
});

it.runIf(desktop)('removes a partial file on interruption and never opens it', async () => {
  mock.download.mockImplementationOnce(async (_, file) => {
    await fs.writeFile(file, 'partial');
    throw new Error('interrupted');
  });
  const updater = createUpdater(vi.fn(), vi.fn());
  await updater.run('check');
  await updater.run('download');
  expect(updater.status().phase).toBe('failed');
  await expect(fs.stat(mock.download.mock.calls[0][1])).rejects.toMatchObject({ code: 'ENOENT' });
  expect(mock.open).not.toHaveBeenCalled();
});
