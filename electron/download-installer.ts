import { session, type DownloadItem } from 'electron';
import type { Installer } from './release';

// Use Chromium's downloader so the OS can mark the installer as downloaded.
// A separate session keeps installers out of the image/export save handler.
export function downloadInstaller(
  installer: Installer,
  destination: string,
  progress: (bytes: number) => void,
) {
  const downloads = session.fromPartition('desktop-updates');
  return new Promise<void>((resolve, reject) => {
    let active: DownloadItem | undefined;
    function timeout() {
      downloads.off('will-download', start);
      active?.cancel();
      reject(new Error('Installer download timed out'));
    }
    const timer = setTimeout(timeout, 60_000);
    function start(event: Electron.Event, item: DownloadItem) {
      if (item.getURLChain()[0] !== installer.url) {
        event.preventDefault();
        return;
      }
      downloads.off('will-download', start);
      active = item;
      item.setSavePath(destination);
      item.on('updated', (_, state) => {
        if (state === 'interrupted' || item.getReceivedBytes() > installer.size) {
          item.cancel();
          return;
        }
        timer.refresh();
        progress(item.getReceivedBytes());
      });
      item.once('done', (_, state) => {
        clearTimeout(timer);
        if (state === 'completed') resolve();
        else reject(new Error('Installer download ' + state));
      });
    }
    downloads.on('will-download', start);
    try {
      downloads.downloadURL(installer.url);
    } catch (error) {
      clearTimeout(timer);
      downloads.off('will-download', start);
      reject(error);
    }
  });
}
