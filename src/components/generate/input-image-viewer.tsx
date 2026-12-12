'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Pencil, RotateCw, Star, StarOff, Trash2, X } from 'lucide-react';

import { useLocale } from '@/components/i18n/locale-provider';
import type { DraftImage } from '@/components/input-draft/draft-state';
import type { TranslationKey } from '@/lib/i18n';

import styles from './input-image-viewer.module.css';

export type InputImageAction = {
  type: 'remove' | 'retry' | 'set-main' | 'unset-main' | 'edit';
  key: string;
};

type ViewerAction = InputImageAction['type'];

/** W2 actions by card state: never more than three, never a disabled one. */
export function inputViewerActions(status: DraftImage['status'], main: boolean): ViewerAction[] {
  if (status === 'ready') return [main ? 'unset-main' : 'set-main', 'edit', 'remove'];
  if (status === 'failed') return ['retry', 'remove'];
  return ['remove'];
}

const ACTION_VIEW = {
  'set-main': { icon: Star, label: 'generate.input.setMain' },
  'unset-main': { icon: StarOff, label: 'generate.input.unsetMain' },
  edit: { icon: Pencil, label: 'generate.input.edit' },
  retry: { icon: RotateCw, label: 'generate.input.retry' },
  remove: { icon: Trash2, label: 'generate.input.remove' },
} as const satisfies Record<ViewerAction, { icon: React.ComponentType<{ 'aria-hidden'?: boolean }>; label: TranslationKey }>;

/** W2: the input image on the page's frosted glass, with at most three actions. */
export function InputImageViewer({
  images,
  mainKey,
  annotationCount,
  activeKey,
  onActiveChange,
  onClose,
  onAction,
}: {
  images: readonly DraftImage[];
  mainKey: string | null;
  annotationCount: number;
  activeKey: string;
  onActiveChange: (key: string) => void;
  onClose: () => void;
  onAction: (action: InputImageAction) => void;
}) {
  const { t } = useLocale();
  const index = images.findIndex((image) => image.key === activeKey);
  const image = images[index];
  if (!image) return null;
  const main = image.key === mainKey;
  const title = [
    t('generate.input.number', { number: image.number }),
    main ? t('generate.input.main') : null,
    main && annotationCount > 0 ? `✎${annotationCount}` : null,
    image.status === 'unavailable' ? t('generate.input.unavailableShort') : null,
  ].filter(Boolean).join(' · ');
  const act = (type: InputImageAction['type']) => onAction({ type, key: image.key });
  // The glass around the image is the backdrop: clicking it closes the viewer.
  const closeOnBackdrop = (event: React.MouseEvent) => {
    if (event.target === event.currentTarget) onClose();
  };
  const step = (delta: number) => {
    if (images.length < 2) return;
    const next = images[(index + delta + images.length) % images.length];
    if (next) onActiveChange(next.key);
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          className={styles.viewer}
          onClick={closeOnBackdrop}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              step(event.key === 'ArrowLeft' ? -1 : 1);
            }
          }}
        >
          <DialogPrimitive.Title className={styles.title}>{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {t('generate.input.viewerTitle')}
          </DialogPrimitive.Description>
          <DialogPrimitive.Close className={styles.close} aria-label={t('dialogs.close')}>
            <X aria-hidden="true" />
          </DialogPrimitive.Close>

          <div className={styles.stage} onClick={closeOnBackdrop}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.previewUrl} alt={title} data-status={image.status} />
          </div>

          <div className={styles.bar} role="toolbar" aria-label={title}>
            {inputViewerActions(image.status, main).map((type) => {
              const { icon: Icon, label } = ACTION_VIEW[type];
              return (
                <button key={type} type="button" onClick={() => act(type)}>
                  <Icon aria-hidden={true} />
                  {t(label)}
                </button>
              );
            })}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
