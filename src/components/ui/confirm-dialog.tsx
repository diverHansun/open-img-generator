'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { Button } from '@/components/ui/button';

import styles from './confirm-dialog.module.css';

export type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  /** Destructive confirmations read in red; nothing here is a solid accent. */
  tone?: 'danger' | 'default';
};

/**
 * A small light confirmation over whatever is open (including other dialogs).
 * Escape, the backdrop and the cancel button all answer "no".
 */
export function ConfirmDialog({
  options,
  onResult,
}: {
  options: ConfirmOptions;
  onResult: (confirmed: boolean) => void;
}) {
  // This imperative dialog has no Radix Trigger to restore focus to.
  const returnFocus = React.useRef<HTMLElement | null>(null);
  const parentDialog = React.useRef<HTMLElement | null>(null);
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onResult(false)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={styles.overlay} />
        <DialogPrimitive.Content
          role="alertdialog"
          className={styles.content}
          onOpenAutoFocus={() => {
            const active = document.activeElement;
            if (active instanceof HTMLElement) {
              returnFocus.current = active;
              parentDialog.current = active.closest('[role="dialog"]');
            }
          }}
          onCloseAutoFocus={(event) => {
            const target = returnFocus.current?.isConnected ? returnFocus.current : parentDialog.current;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
          }}
          {...(options.description ? {} : { 'aria-describedby': undefined })}
        >
          <DialogPrimitive.Title className={styles.title}>{options.title}</DialogPrimitive.Title>
          {options.description ? (
            <DialogPrimitive.Description className={styles.description}>
              {options.description}
            </DialogPrimitive.Description>
          ) : null}
          <div className={styles.actions}>
            <Button type="button" size="sm" variant="ghost" onClick={() => onResult(false)}>
              {options.cancelLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={options.tone === 'danger' ? 'danger' : 'secondary'}
              onClick={() => onResult(true)}
            >
              {options.confirmLabel}
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** `await confirm(options)` resolves true only when the user confirms. */
export function useConfirmDialog() {
  const [request, setRequest] = React.useState<{
    options: ConfirmOptions;
    resolve: (confirmed: boolean) => void;
  } | null>(null);

  const confirm = React.useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setRequest((current) => {
          current?.resolve(false);
          return { options, resolve };
        });
      }),
    [],
  );

  const dialog = request ? (
    <ConfirmDialog
      options={request.options}
      onResult={(confirmed) => {
        request.resolve(confirmed);
        setRequest(null);
      }}
    />
  ) : null;

  return { confirm, dialog };
}
