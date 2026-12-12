'use client';

import * as React from 'react';

import { useLocale } from '@/components/i18n/locale-provider';
import { useWorkspaceNotices } from '@/components/shell/workspace-notices';
import { ApiClientError, getBrowserWebClientRuntime } from '@/lib/web-client';

import type { GeneratedImageRef } from './draft-state';
import { useInputDraft } from './input-draft-provider';

export type GeneratedImageAction = 'reference' | 'edit';

/** Gone for good, as opposed to our own disk failing to save it (worth a retry). */
export function isExpiredImageError(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return false;
  if (error.code === 'STORAGE_ERROR') {
    return !error.retryable && error.details?.category !== 'local_write_failed';
  }
  return error.status === 410 || error.code === 'REMOTE_IMAGE_EXPIRED';
}

/** The browser-only relay refused an image over its byte cap (e.g. a large 8K result). */
export function isRelayTooLargeError(error: unknown): boolean {
  return error instanceof ApiClientError && error.code === 'PAYLOAD_TOO_LARGE';
}

/**
 * "用作参考图" and "编辑" on a generated image's preview. Both first pin a
 * provider-linked image locally, then hand it to the draft or the editor.
 * `onDone` closes the preview; failures keep it open with a notice.
 */
export function useGeneratedImageActions() {
  const client = React.useMemo(() => getBrowserWebClientRuntime().client, []);
  const { t } = useLocale();
  const { showWorkspaceNotice } = useWorkspaceNotices();
  const { addGeneratedImage, showImageMode, openImageEditor } = useInputDraft();
  const [pending, setPending] = React.useState<GeneratedImageAction | null>(null);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = React.useCallback(
    async (action: GeneratedImageAction, image: GeneratedImageRef & { sessionId: string }, onDone: () => void) => {
      if (pending) return;
      setPending(action);
      try {
        await client.pinImage(image.id);
      } catch (error) {
        if (mounted.current) {
          setPending(null);
          showWorkspaceNotice({
            variant: 'error',
            title: t(isExpiredImageError(error)
              ? (action === 'edit' ? 'generate.input.expiredEdit' : 'generate.input.expired')
              : isRelayTooLargeError(error)
                ? 'generate.input.tooLargeToRelay'
                : 'generate.input.pinError'),
          });
        }
        return;
      }
      if (!mounted.current) return;
      setPending(null);
      onDone();
      if (action === 'edit') {
        openImageEditor({ entry: 'generated', image, sessionId: image.sessionId });
        return;
      }
      addGeneratedImage(image);
      showImageMode();
    },
    [addGeneratedImage, client, openImageEditor, pending, showImageMode, showWorkspaceNotice, t],
  );

  return { pending, run };
}
