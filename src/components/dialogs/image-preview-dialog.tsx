'use client';

import * as React from 'react';
import { ArrowRight, Download, ImageOff, Trash2 } from 'lucide-react';

import { FavoriteButton } from '@/components/generation/favorite-button';
import { RetiredModelBadge } from '@/components/generation/retired-model-badge';
import { useLocale } from '@/components/i18n/locale-provider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { accessibleExcerpt } from '@/lib/a11y';
import { formatDateTime } from '@/lib/i18n/format';

import styles from './image-preview-dialog.module.css';

export type PreviewImage = {
  id: string;
  url: string;
  width: number | null;
  height: number | null;
};

export function ImagePreviewDialog({
  open,
  onOpenChange,
  image,
  prompt,
  projectTitle,
  provider,
  model,
  favoritedAt,
  favorited,
  favoritePending,
  onFavoriteChange,
  onViewGeneration,
  downloadUrl,
  deletePending,
  deleteError,
  onDelete,
  returnFocus,
  suppressReturnFocus = false,
  imageActions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  image: PreviewImage;
  prompt: string;
  projectTitle?: string;
  provider?: string;
  model?: string;
  favoritedAt?: string;
  favorited?: boolean;
  favoritePending?: boolean;
  onFavoriteChange?: (next: boolean) => void;
  onViewGeneration?: () => void;
  downloadUrl?: string;
  deletePending?: boolean;
  deleteError?: string | null;
  onDelete?: () => void;
  returnFocus?: HTMLElement | null;
  suppressReturnFocus?: boolean;
  /** Floats on the image; hidden when the image fails to load. */
  imageActions?: React.ReactNode;
}) {
  const { locale, t } = useLocale();
  const [imageFailed, setImageFailed] = React.useState(false);
  const accessiblePrompt = accessibleExcerpt(prompt);

  React.useEffect(() => setImageFailed(false), [image.id]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={t('dialogs.close')}
        className={styles.dialog}
        onCloseAutoFocus={(event) => {
          if (suppressReturnFocus) {
            event.preventDefault();
            return;
          }
          if (returnFocus?.isConnected) {
            event.preventDefault();
            returnFocus.focus();
          }
        }}
      >
        <DialogTitle className="sr-only">
          {t('dialogs.imagePreviewTitle')}
        </DialogTitle>
        <DialogDescription className="sr-only">{accessiblePrompt}</DialogDescription>

        <figure className={styles.figure}>
          {imageFailed ? (
            <div className={styles.imageError} role="img" aria-label={accessiblePrompt}>
              <ImageOff aria-hidden="true" />
            </div>
          ) : (
            <img
              src={image.url}
              width={image.width ?? undefined}
              height={image.height ?? undefined}
              alt={accessiblePrompt}
              onError={() => setImageFailed(true)}
            />
          )}
          {imageFailed ? null : imageActions}
          {downloadUrl ? (
            <Button asChild type="button" variant="secondary" className={styles.downloadOverlay}>
              <a
                href={downloadUrl}
                download
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('dialogs.downloadImage')}
                title={t('dialogs.downloadImage')}
              >
                <Download aria-hidden="true" />
              </a>
            </Button>
          ) : null}
        </figure>

        <aside className={styles.details}>
          <div className={styles.detailHeading}>
            <div>
              <span>{t('dialogs.imagePreviewTitle')}</span>
              <strong>{model ?? provider ?? t('dialogs.results')}</strong>
            </div>
            {favorited !== undefined && onFavoriteChange ? (
              <FavoriteButton
                favorited={favorited}
                pending={favoritePending}
                onChange={onFavoriteChange}
              />
            ) : null}
          </div>

          <dl className={styles.metadata}>
            {projectTitle ? (
              <div>
                <dt>{t('dialogs.workspace')}</dt>
                <dd>{projectTitle}</dd>
              </div>
            ) : null}
            {provider ? (
              <div>
                <dt>{t('dialogs.provider')}</dt>
                <dd>{provider}</dd>
              </div>
            ) : null}
            {model ? (
              <div>
                <dt>{t('dialogs.model')}</dt>
                <dd className={styles.mono}>
                  {model}
                  <RetiredModelBadge provider={provider} model={model} />
                </dd>
              </div>
            ) : null}
            {favoritedAt ? (
              <div>
                <dt>{t('dialogs.favoritedAt')}</dt>
                <dd>{formatDateTime(favoritedAt, locale)}</dd>
              </div>
            ) : null}
          </dl>

          <section className={styles.promptSection}>
            <h3>{t('dialogs.prompt')}</h3>
            <p>{prompt}</p>
          </section>

          {deleteError ? (
            <p className={styles.inlineError} role="alert">
              {deleteError}
            </p>
          ) : null}

          {onDelete ? (
            <div className={styles.imageActions}>
              {onDelete ? (
                <Button
                  type="button"
                  variant="danger"
                  disabled={deletePending}
                  onClick={onDelete}
                >
                  <Trash2 aria-hidden="true" />
                  {deletePending
                    ? t('dialogs.deletingImage')
                    : t('dialogs.deleteImage')}
                </Button>
              ) : null}
            </div>
          ) : null}

          {onViewGeneration ? (
            <Button
              type="button"
              variant="secondary"
              className={styles.viewGeneration}
              onClick={onViewGeneration}
            >
              {t('dialogs.viewGeneration')}
              <ArrowRight aria-hidden="true" />
            </Button>
          ) : null}
        </aside>
      </DialogContent>
    </Dialog>
  );
}
