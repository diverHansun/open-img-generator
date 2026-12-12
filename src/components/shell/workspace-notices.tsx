'use client';

import * as React from 'react';

import { InlineNotice } from '@/components/ui/inline-notice';
import { ApiClientError } from '@/lib/web-client';

import styles from './workspace-shell.module.css';

export const WORKSPACE_NOTICE_DURATION_MS = 3_000;
/** A notice with something to click stays long enough to reach it. */
export const WORKSPACE_NOTICE_ACTION_DURATION_MS = 6_000;

export type WorkspaceNotice = Readonly<{
  id: string;
  variant: 'info' | 'warning' | 'error' | 'success';
  title: string;
  detail?: string;
  /** One plain text link, e.g. "查看"; clicking it also dismisses the notice. */
  action?: Readonly<{ label: string; onClick: () => void }>;
}>;

export function workspaceNoticeDuration(notice: Pick<WorkspaceNotice, 'action'>): number {
  return notice.action ? WORKSPACE_NOTICE_ACTION_DURATION_MS : WORKSPACE_NOTICE_DURATION_MS;
}

export function prependWorkspaceNotice(
  notices: readonly WorkspaceNotice[],
  notice: WorkspaceNotice,
): WorkspaceNotice[] {
  return [notice, ...notices];
}

export function dismissWorkspaceNotice(
  notices: readonly WorkspaceNotice[],
  id: string,
): WorkspaceNotice[] {
  return notices.filter((notice) => notice.id !== id);
}

export type WorkspaceNoticeInput = Omit<WorkspaceNotice, 'id'>;

export function favoriteSuccessNotice(title: string): WorkspaceNoticeInput {
  return { variant: 'success', title };
}

export function favoriteErrorNotice(
  title: string,
  detail?: string,
): WorkspaceNoticeInput {
  return {
    variant: 'error',
    title,
    ...(detail ? { detail } : {}),
  };
}

type FavoriteSaveErrorMessages = Readonly<{
  generic: string;
  retryable: string;
  storage: string;
  unavailable: string;
}>;

const UNAVAILABLE_IMAGE_CODES = new Set([
  'REMOTE_IMAGE_EXPIRED',
  'IMAGE_MISSING',
  'IMAGE_EXPIRED',
  'IMAGE_DELETED',
  'PAYLOAD_TOO_LARGE',
]);

export function favoriteSaveErrorNotice(
  error: unknown,
  messages: FavoriteSaveErrorMessages,
): WorkspaceNoticeInput {
  if (error instanceof ApiClientError) {
    if (error.code === 'STORAGE_ERROR') {
      return error.retryable || error.details?.category === 'local_write_failed'
        ? favoriteErrorNotice(messages.retryable, messages.storage)
        : favoriteErrorNotice(messages.unavailable);
    }
    if (error.status === 410 || UNAVAILABLE_IMAGE_CODES.has(error.code)) {
      return favoriteErrorNotice(messages.unavailable);
    }
  }
  return favoriteErrorNotice(messages.generic);
}

export type WorkspaceNoticeContextValue = Readonly<{
  showWorkspaceNotice: (notice: WorkspaceNoticeInput) => void;
}>;

const WorkspaceNoticeContext = React.createContext<WorkspaceNoticeContextValue | null>(null);

export function useWorkspaceNotices(): WorkspaceNoticeContextValue {
  const context = React.useContext(WorkspaceNoticeContext);
  if (!context) {
    throw new Error('useWorkspaceNotices must be used inside WorkspaceShell');
  }
  return context;
}

export function WorkspaceNoticeProvider({ children }: { children: React.ReactNode }) {
  const [notices, setNotices] = React.useState<WorkspaceNotice[]>([]);
  const timers = React.useRef(new Map<string, number>());

  const dismiss = React.useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
    setNotices((current) => dismissWorkspaceNotice(current, id));
  }, []);

  const showWorkspaceNotice = React.useCallback((input: WorkspaceNoticeInput) => {
    const id = crypto.randomUUID();
    setNotices((current) => prependWorkspaceNotice(current, { ...input, id }));
    timers.current.set(id, window.setTimeout(() => dismiss(id), workspaceNoticeDuration(input)));
  }, [dismiss]);

  React.useEffect(() => () => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current.clear();
  }, []);

  const value = React.useMemo<WorkspaceNoticeContextValue>(
    () => ({ showWorkspaceNotice }),
    [showWorkspaceNotice],
  );

  return (
    <WorkspaceNoticeContext.Provider value={value}>
      {children}
      <div className={styles.noticeStack} aria-live="polite" aria-relevant="additions">
        {notices.map((notice) => (
          <InlineNotice
            key={notice.id}
            className={styles.noticeCard}
            style={{ animationDuration: `${workspaceNoticeDuration(notice)}ms` }}
            variant={notice.variant}
            title={notice.title}
            action={notice.action ? (
              <button
                type="button"
                className={styles.noticeAction}
                onClick={() => {
                  dismiss(notice.id);
                  notice.action?.onClick();
                }}
              >
                {notice.action.label}
              </button>
            ) : undefined}
          >
            {notice.detail ? <p>{notice.detail}</p> : null}
          </InlineNotice>
        ))}
      </div>
    </WorkspaceNoticeContext.Provider>
  );
}
