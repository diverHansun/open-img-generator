import { contextBridge, ipcRenderer } from 'electron';

import {
  DESKTOP_API_GLOBAL,
  desktopIpcChannels,
  type DesktopBridge,
  type UpdateAction,
  type UpdateState,
} from '../src/lib/desktop-bridge';

const bridge: DesktopBridge = Object.freeze({
  update: (action: UpdateAction) => ipcRenderer.invoke(desktopIpcChannels.update, action),
  onUpdate: (listener: (state: UpdateState) => void) => {
    const receive = (_event: Electron.IpcRendererEvent, state: UpdateState) => listener(state);
    ipcRenderer.on(desktopIpcChannels.updateState, receive);
    return () => { ipcRenderer.off(desktopIpcChannels.updateState, receive); };
  },
  getRuntimeInfo: () => ipcRenderer.invoke(desktopIpcChannels.runtimeInfo),
  openDataDirectory: () =>
    ipcRenderer.invoke(desktopIpcChannels.openDataDirectory),
  chooseDownloadDirectory: () =>
    ipcRenderer.invoke(desktopIpcChannels.chooseDownloadDirectory),
  resetDownloadDirectory: () =>
    ipcRenderer.invoke(desktopIpcChannels.resetDownloadDirectory),
});

contextBridge.exposeInMainWorld(DESKTOP_API_GLOBAL, bridge);
