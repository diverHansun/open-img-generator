'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { useLocale } from '@/components/i18n/locale-provider';
import type { Annotation } from '@/lib/image-edit/contract';

import type { ImageSize } from './geometry';
import { MarkupOverlay } from './markup-overlay';
import styles from './image-editor.module.css';

/**
 * W4: a past main image with the annotations it was sent with, read only.
 * Nothing to edit here: just the image, its markup and close.
 */
export function AnnotatedImageDialog({
  url,
  title,
  annotations,
  onClose,
}: {
  url: string;
  title: string;
  annotations: readonly Annotation[];
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [size, setSize] = React.useState<ImageSize | null>(null);
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          className={styles.lightbox}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <DialogPrimitive.Title className={styles.lightboxTitle}>{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {t('generate.input.annotationCount', { count: annotations.length })}
          </DialogPrimitive.Description>
          <DialogPrimitive.Close className={`${styles.iconButton} ${styles.lightboxClose}`} aria-label={t('dialogs.close')}>
            <X aria-hidden="true" />
          </DialogPrimitive.Close>
          <figure className={styles.lightboxFigure}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={title}
              onLoad={(event) => {
                const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                if (width > 0 && height > 0) setSize({ width, height });
              }}
            />
            {size ? <MarkupOverlay className={styles.lightboxMarkup} items={annotations} size={size} /> : null}
          </figure>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
