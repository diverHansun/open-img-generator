'use client';

import * as React from 'react';
import { ArrowLeft, Download, ImageOff } from 'lucide-react';

import { FavoriteButton } from '@/components/generation/favorite-button';
import { GenerationInputs } from '@/components/generation/generation-inputs';
import {
  getJobErrorDiagnosticReference,
  getJobErrorMessage,
  isWaitingForProvider,
  shouldShowJobError,
} from '@/components/generation/job-error';
import { reconcileGenerationSnapshot } from '@/components/generation/generation-view-state';
import { GenerationStatus } from '@/components/generation/generation-status';
import { RetiredModelBadge } from '@/components/generation/retired-model-badge';
import { useLocale } from '@/components/i18n/locale-provider';
import {
  favoriteErrorNotice,
  favoriteSaveErrorNotice,
  favoriteSuccessNotice,
  useWorkspaceNotices,
} from '@/components/shell/workspace-notices';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { accessibleExcerpt } from '@/lib/a11y';
import { formatDateTime } from '@/lib/i18n/format';
import { imageDownloadUrl } from '@/lib/web-client/image-download';
import {
  ApiClientError,
  getBrowserWebClientRuntime,
  type GalleryItem,
  type GenerationView,
  type ImageView,
} from '@/lib/web-client';

import { GeneratedImageActions } from './generated-image-actions';
import styles from './generation-detail-dialog.module.css';

export type GenerationFavoriteChange = {
  imageId: string;
  favorited: boolean;
  galleryItem?: GalleryItem;
};

export function settleFavoriteMutation({
  mounted,
  open,
  onSettled,
}: {
  mounted: () => boolean;
  open: () => boolean;
  onSettled: () => void;
}): boolean {
  if (!mounted()) return false;
  onSettled();
  return mounted() && open();
}

export function reconcileCompletedFavoriteChange({
  mounted,
  open,
  onSettled,
  onFavoriteChange,
  change,
}: {
  mounted: () => boolean;
  open: () => boolean;
  onSettled?: () => void;
  onFavoriteChange?: (change: GenerationFavoriteChange) => void;
  change: GenerationFavoriteChange;
}): boolean {
  if (!mounted()) return false;
  onSettled?.();
  onFavoriteChange?.(change);
  return mounted() && open();
}

type FavoriteMutation = {
  value: boolean;
  pending: boolean;
};

function patchFavorite(
  view: GenerationView,
  imageId: string,
  favorited: boolean,
): GenerationView {
  return {
    ...view,
    images: view.images.map((image) =>
      image.id === imageId ? { ...image, favorited } : image,
    ),
  };
}

function ResultImage({
  image,
  prompt,
  onFail,
}: {
  image: ImageView;
  prompt: string;
  onFail?: () => void;
}) {
  const { t } = useLocale();
  const [failed, setFailed] = React.useState(false);
  const accessiblePrompt = accessibleExcerpt(prompt);
  if (failed || image.url === null) {
    const label = image.url === null
      ? t(`generation.image.${image.availability}`)
      : accessiblePrompt;
    return (
      <span className={styles.resultImageError} role="img" aria-label={label}>
        <ImageOff aria-hidden="true" />
        {image.url === null ? <small>{label}</small> : null}
      </span>
    );
  }
  return (
    <img
      src={image.url}
      width={image.width ?? undefined}
      height={image.height ?? undefined}
      alt={accessiblePrompt}
      loading="lazy"
      onError={() => {
        setFailed(true);
        onFail?.();
      }}
    />
  );
}

export function GenerationDetailDialog({
  generationId,
  open,
  onOpenChange,
  projectTitle,
  returnFocus,
  onFavoriteChange,
}: {
  generationId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectTitle?: string;
  returnFocus?: HTMLElement | null;
  onFavoriteChange?: (change: GenerationFavoriteChange) => void;
}) {
  const { client, generationPollRegistry } = React.useMemo(
    () => getBrowserWebClientRuntime(),
    [],
  );
  const { locale, t } = useLocale();
  const { showWorkspaceNotice } = useWorkspaceNotices();
  const [view, setView] = React.useState<GenerationView | null>(null);
  const [loadError, setLoadError] = React.useState<Error | null>(null);
  const [retryNonce, setRetryNonce] = React.useState(0);
  const [cancelling, setCancelling] = React.useState(false);
  const [cancelError, setCancelError] = React.useState<string | null>(null);
  const [selectedImageId, setSelectedImageId] = React.useState<string | null>(null);
  const [selectedImageFailed, setSelectedImageFailed] = React.useState(false);
  const [favoriteMutations, setFavoriteMutations] = React.useState<
    Record<string, FavoriteMutation>
  >({});
  const previousGenerationId = React.useRef<string | null>(null);
  const backButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const resultTriggersRef = React.useRef(new Map<string, HTMLButtonElement>());
  const returnImageIdRef = React.useRef<string | null>(null);
  const mountedRef = React.useRef(false);
  const openRef = React.useRef(open);
  openRef.current = open;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const changedGeneration = previousGenerationId.current !== generationId;
    previousGenerationId.current = generationId;
    if (changedGeneration) {
      setView(null);
      setSelectedImageId(null);
      setFavoriteMutations({});
      returnImageIdRef.current = null;
    }
    setLoadError(null);
    setCancelError(null);
    const unsubscribe = generationPollRegistry.subscribe(generationId, {
      onUpdate: (nextView) => {
        setView((current) => reconcileGenerationSnapshot(current, nextView));
        setLoadError(null);
      },
      onError: (cause) => {
        setLoadError(
          cause instanceof Error ? cause : new Error('Generation detail request failed'),
        );
      },
    });
    return unsubscribe;
  }, [generationId, generationPollRegistry, open, retryNonce]);

  React.useEffect(() => {
    if (!open) {
      previousGenerationId.current = null;
      setSelectedImageId(null);
      returnImageIdRef.current = null;
    }
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    if (selectedImageId) {
      backButtonRef.current?.focus();
      return;
    }
    const imageId = returnImageIdRef.current;
    if (!imageId) return;
    resultTriggersRef.current.get(imageId)?.focus();
    returnImageIdRef.current = null;
  }, [open, selectedImageId]);

  const updateFavorite = React.useCallback(
    async (imageId: string, next: boolean) => {
      setFavoriteMutations((current) => ({
        ...current,
        [imageId]: { value: next, pending: true },
      }));
      try {
        const galleryItem = next
          ? await client.addFavoriteWithBrowserFallback(imageId)
          : undefined;
        if (!next) await client.removeFavorite(imageId);
        const shouldUpdateDialog = reconcileCompletedFavoriteChange({
          mounted: () => mountedRef.current,
          open: () => openRef.current,
          onSettled: () => setFavoriteMutations((current) => ({
            ...current,
            [imageId]: { value: next, pending: false },
          })),
          onFavoriteChange,
          change: { imageId, favorited: next, galleryItem },
        });
        if (!shouldUpdateDialog) return;
        setView((current) =>
          current ? patchFavorite(current, imageId, next) : current,
        );
        showWorkspaceNotice(
          favoriteSuccessNotice(
            t(next ? 'dialogs.favoriteAdded' : 'dialogs.favoriteRemoved'),
          ),
        );
      } catch (error) {
        const shouldPresentFailure = settleFavoriteMutation({
          mounted: () => mountedRef.current,
          open: () => openRef.current,
          onSettled: () => setFavoriteMutations((current) => ({
            ...current,
            [imageId]: {
              value: !next,
              pending: false,
            },
          })),
        });
        if (!shouldPresentFailure) return;
        showWorkspaceNotice(next
          ? favoriteSaveErrorNotice(error, {
            generic: t('dialogs.favoriteError'),
            retryable: t('dialogs.favoriteError'),
            storage: t('dialogs.favoriteStorageError'),
            unavailable: t('dialogs.favoriteUnavailable'),
          })
          : favoriteErrorNotice(t('dialogs.favoriteError')));
      }
    },
    [client, onFavoriteChange, showWorkspaceNotice, t],
  );

  const cancel = React.useCallback(async () => {
    setCancelling(true);
    setCancelError(null);
    try {
      const nextView = await client.cancelGeneration(generationId);
      setView((current) => reconcileGenerationSnapshot(current, nextView));
    } catch {
      setCancelError(t('dialogs.cancelError'));
    } finally {
      setCancelling(false);
    }
  }, [client, generationId, t]);

  const selectedImage = view?.images.find(
    (image) => image.id === selectedImageId && image.url !== null,
  );
  const terminal = view
    ? view.jobs.length > 0 &&
      view.jobs.every((job) =>
        ['completed', 'failed', 'cancelled'].includes(job.status),
      )
    : false;
  const notFound = loadError instanceof ApiClientError && loadError.status === 404;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={t('dialogs.close')}
        className={styles.dialog}
        onCloseAutoFocus={(event) => {
          if (returnFocus?.isConnected) {
            event.preventDefault();
            returnFocus.focus();
          }
        }}
      >
        <DialogTitle className="sr-only">{t('dialogs.generationTitle')}</DialogTitle>
        <DialogDescription className="sr-only">
          {view ? accessibleExcerpt(view.prompt) : t('dialogs.detailLoadError')}
        </DialogDescription>

        {selectedImage && view ? (
          <section className={styles.singleImageView}>
            <Button
              ref={backButtonRef}
              type="button"
              variant="secondary"
              size="sm"
              className={styles.backButton}
              onClick={() => setSelectedImageId(null)}
            >
              <ArrowLeft aria-hidden="true" />
              {t('dialogs.backToDetail')}
            </Button>
            <ResultImage
              key={selectedImage.id}
              image={selectedImage}
              prompt={view.prompt}
              onFail={() => setSelectedImageFailed(true)}
            />
            {selectedImageFailed || selectedImage.url === null ? null : (
              <GeneratedImageActions
                image={{ ...selectedImage, url: selectedImage.url }}
                projectId={view.projectId}
                sessionId={view.sessionId}
                onDone={() => onOpenChange(false)}
              />
            )}
            <Button asChild type="button" variant="secondary" className={styles.singleDownload}>
              <a
                href={imageDownloadUrl(selectedImage.id)}
                download
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('dialogs.downloadImage')}
                title={t('dialogs.downloadImage')}
              >
                <Download aria-hidden="true" />
              </a>
            </Button>
            <FavoriteButton
              favorited={
                favoriteMutations[selectedImage.id]?.value ?? selectedImage.favorited
              }
              pending={favoriteMutations[selectedImage.id]?.pending}
              onChange={(next) => void updateFavorite(selectedImage.id, next)}
              className={styles.singleFavorite}
            />
          </section>
        ) : view ? (
          <div className={styles.detailView}>
            <header className={styles.header}>
              <div className={styles.titleBlock}>
                <span>{t('dialogs.generationTitle')}</span>
                <GenerationStatus status={view.status} jobs={view.jobs} />
              </div>
              {!terminal ? (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={cancelling}
                  onClick={() => void cancel()}
                >
                  {cancelling
                    ? t('dialogs.cancelling')
                    : t('dialogs.cancelGeneration')}
                </Button>
              ) : null}
            </header>

            <section className={styles.prompt}>
              <p>{view.prompt}</p>
              <dl className={styles.timestamps}>
                {projectTitle ? (
                  <div>
                    <dt>{t('dialogs.workspace')}</dt>
                    <dd>{projectTitle}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>{t('dialogs.createdAt')}</dt>
                  <dd>{formatDateTime(view.createdAt, locale)}</dd>
                </div>
                <div>
                  <dt>{t('dialogs.updatedAt')}</dt>
                  <dd>{formatDateTime(view.updatedAt, locale)}</dd>
                </div>
              </dl>
            </section>

            {view.inputs?.length ? (
              <div className={styles.section}>
                <GenerationInputs view={view} />
              </div>
            ) : null}

            {loadError ? (
              <div className={styles.inlineNotice} role="status">
                <span>
                  {loadError instanceof ApiClientError && loadError.retryable
                    ? t('dialogs.autoRetry')
                    : t('dialogs.detailLoadError')}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setRetryNonce((value) => value + 1)}
                >
                  {t('dialogs.retry')}
                </Button>
              </div>
            ) : null}
            {cancelError ? (
              <p className={styles.cancelError} role="alert">
                {cancelError}
              </p>
            ) : null}

            <section className={styles.section}>
              <h3>{t('dialogs.jobs')}</h3>
              <div className={styles.jobList}>
                {view.jobs.map((job) => {
                  const imageCount = view.images.filter(
                    (image) => image.jobId === job.id,
                  ).length;
                  const visibleError = shouldShowJobError(job.status, job.error)
                    ? job.error
                    : undefined;
                  const diagnosticReference = getJobErrorDiagnosticReference(visibleError);
                  const errorMessage = visibleError ? getJobErrorMessage(visibleError) : null;
                  return (
                    <article key={job.id} className={styles.jobRow}>
                      <div className={styles.jobIdentity}>
                        <strong>{job.provider}</strong>
                        <span>{job.model}</span>
                        <RetiredModelBadge provider={job.provider} model={job.model} />
                      </div>
                      <GenerationStatus status={job.status} compact />
                      <span className={styles.jobCount}>
                        {t('dialogs.jobImageCount', { count: imageCount })}
                      </span>
                      {errorMessage ? (
                        <p className={styles.jobError}>
                          {t('dialogs.jobError', {
                            message: t(
                              errorMessage.key,
                              errorMessage.values,
                            ),
                          })}
                          {diagnosticReference ? (
                            <small>
                              {' '}
                              {t('generation.jobError.reference', {
                                reference: diagnosticReference,
                              })}
                            </small>
                          ) : null}
                        </p>
                      ) : null}
                      {isWaitingForProvider(job) ? (
                        <p className={styles.jobNotice} role="status">
                          {t('generation.providerWaiting')}
                        </p>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>

            <section className={styles.section}>
              <h3>{t('dialogs.results')}</h3>
              {view.images.length > 0 ? (
                <div className={styles.resultGrid}>
                  {view.images.map((image, index) => {
                    const mutation = favoriteMutations[image.id];
                    const favorited = mutation?.value ?? image.favorited;
                    return image.url === null ? (
                      <article key={image.id} className={styles.resultItem}>
                        <div className={styles.resultButton}>
                          <ResultImage image={image} prompt={view.prompt} />
                        </div>
                      </article>
                    ) : (
                      <article key={image.id} className={styles.resultItem}>
                        <button
                          ref={(node) => {
                            if (node) resultTriggersRef.current.set(image.id, node);
                            else resultTriggersRef.current.delete(image.id);
                          }}
                          type="button"
                          className={styles.resultButton}
                          aria-label={t('dialogs.viewImage', { index: index + 1 })}
                          onClick={() => {
                            returnImageIdRef.current = image.id;
                            setSelectedImageFailed(false);
                            setSelectedImageId(image.id);
                          }}
                        >
                          <ResultImage image={image} prompt={view.prompt} />
                        </button>
                        <FavoriteButton
                          favorited={favorited}
                          pending={mutation?.pending}
                          onChange={(next) => void updateFavorite(image.id, next)}
                          className={styles.resultFavorite}
                        />
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className={styles.noImages}>{t('dialogs.noImages')}</p>
              )}
            </section>
          </div>
        ) : notFound ? (
          <section className={styles.state}>
            <h2>{t('dialogs.detailNotFound')}</h2>
            <p>{t('dialogs.detailNotFoundText')}</p>
          </section>
        ) : loadError ? (
          <section className={styles.state}>
            <h2>{t('dialogs.detailLoadError')}</h2>
            <p>{t('dialogs.detailLoadErrorText')}</p>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRetryNonce((value) => value + 1)}
            >
              {t('dialogs.retry')}
            </Button>
          </section>
        ) : (
          <section
            className={styles.loading}
            role="status"
            aria-label={t('dialogs.generationTitle')}
          >
            <span />
            <span />
            <span />
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
