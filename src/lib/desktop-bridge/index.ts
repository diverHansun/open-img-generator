export const DESKTOP_API_GLOBAL = 'openImageGeneratorDesktop' as const;

export const desktopIpcChannels = {
  update: 'desktop:update',
  updateState: 'desktop:update-state',
  runtimeInfo: 'desktop:runtime-info',
  openDataDirectory: 'desktop:open-data-directory',
  chooseDownloadDirectory: 'desktop:choose-download-directory',
  resetDownloadDirectory: 'desktop:reset-download-directory',
} as const;

export type DesktopCredentialStorageMode =
  | 'encrypted-file'
  | 'session-memory';

export type DesktopRuntimeInfo = {
  platform: 'darwin' | 'win32';
  appVersion: string;
  dataDirectory: string;
  downloadDirectory: string;
  defaultDownloadDirectory: string;
  credentialStorageMode: DesktopCredentialStorageMode;
};

export type UpdateAction = 'check' | 'download' | 'install' | 'skip' | 'dismiss' | 'status';
export type UpdateState = {
  phase: 'idle' | 'checking' | 'current' | 'unavailable' | 'available' | 'downloading'
    | 'verifying' | 'ready' | 'opening' | 'failed' | 'invalid';
  visible: boolean;
  skipped?: boolean;
  version?: string;
  notes?: string;
  size?: number;
  received?: number;
  platform?: string;
};

export type DesktopBridge = {
  update(action: UpdateAction): Promise<void>;
  onUpdate(listener: (state: UpdateState) => void): () => void;
  getRuntimeInfo(): Promise<DesktopRuntimeInfo>;
  openDataDirectory(): Promise<void>;
  chooseDownloadDirectory(): Promise<DesktopRuntimeInfo>;
  resetDownloadDirectory(): Promise<DesktopRuntimeInfo>;
};

declare global {
  interface Window {
    openImageGeneratorDesktop?: DesktopBridge;
  }
}

export function getDesktopBridge(): DesktopBridge | undefined {
  return typeof window === 'undefined'
    ? undefined
    : window[DESKTOP_API_GLOBAL];
}
