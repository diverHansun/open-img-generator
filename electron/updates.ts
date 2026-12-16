import fs from 'node:fs/promises';
import path from 'node:path';
import { app, net, shell } from 'electron';
import type { UpdateAction, UpdateState } from '../src/lib/desktop-bridge';
import { downloadInstaller } from './download-installer';
import { repository, selectInstaller, verifyInstaller, type Installer } from './release';

export function createUpdater(send: (state: UpdateState) => void, log: (message: string) => void) {
  const cache = path.join(app.getPath('userData'), 'updates');
  const skipped = path.join(app.getPath('userData'), 'skipped-version');
  let state: UpdateState = { phase: 'idle', visible: false };
  let installer: Installer | undefined;
  let file = '';

  function publish(change: Partial<UpdateState>) {
    state = { ...state, ...change };
    send(state);
  }

  async function check(manual: boolean) {
    installer = undefined;
    state = { phase: 'checking', visible: manual, platform: process.platform };
    send(state);
    const response = await net.fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
      credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Release check HTTP ' + response.status);
    const result = selectInstaller(await response.json(), app.getVersion(), process.platform, process.arch);
    if (typeof result === 'string') return publish({ phase: result });
    const ignored = await fs.readFile(skipped, 'utf8').catch(() => '');
    installer = result;
    publish({
      phase: 'available', skipped: !state.visible && ignored === result.version,
      version: result.version, notes: result.notes, size: result.size,
    });
  }

  async function download(asset: Installer) {
    publish({ phase: 'downloading', received: 0, skipped: false });
    await fs.mkdir(cache, { recursive: true, mode: 0o700 });
    file = path.join(cache, asset.name);
    if (await verifyInstaller(file, asset).catch(() => false)) {
      publish({ phase: 'ready' });
      return;
    }
    await fs.rm(file, { force: true });
    try {
      await downloadInstaller(asset, file, received => publish({ received }));
    } catch (error) {
      await fs.rm(file, { force: true });
      throw error;
    }
    publish({ phase: 'verifying' });
    if (!await verified(asset)) return;
    publish({ phase: 'ready' });
  }

  async function verified(asset: Installer) {
    if (await verifyInstaller(file, asset)) return true;
    await fs.rm(file, { force: true });
    publish({ phase: 'invalid', visible: true });
    return false;
  }

  async function run(action: UpdateAction | 'startup') {
    try {
      if (action === 'startup' && state.phase === 'idle' && app.isPackaged) {
        // Remove only the installer of the version that is now running.
        const suffix = process.platform === 'win32' ? 'win-x64-setup.exe' : process.arch + '.dmg';
        const installed = `open-img-generator-${app.getVersion()}-${suffix}`;
        void fs.rm(path.join(cache, installed), { force: true }).catch(() => {});
        await check(false);
      } else if (action === 'check') {
        if (['idle', 'failed', 'invalid', 'current', 'unavailable'].includes(state.phase)) {
          await check(true);
        } else publish({ visible: true });
      } else if (action === 'dismiss') {
        publish({ visible: false });
      } else if (action === 'skip' && installer && state.phase === 'available') {
        publish({ visible: false, skipped: true });
        await fs.writeFile(skipped, installer.version).catch(() => {
          log('Could not save skipped update version');
        });
      } else if (action === 'download' && installer && state.phase === 'available') {
        await download(installer);
      } else if (action === 'install' && installer && state.phase === 'ready') {
        publish({ phase: 'opening' });
        if (!await verified(installer)) return;
        const error = await shell.openPath(file);
        if (error) throw new Error(error);
        app.quit();
      }
    } catch (error) {
      log(`Update ${action} failed: ${String(error)}`);
      publish({ phase: 'failed', visible: state.visible || action !== 'startup' });
    }
  }

  return { run, status: () => state };
}
