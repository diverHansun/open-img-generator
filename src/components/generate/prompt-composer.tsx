'use client';

import * as React from 'react';
import { Pencil, Plus, X } from 'lucide-react';

import { useLocale } from '@/components/i18n/locale-provider';
import type {
  DraftImage,
  InputBlocker,
  InputDraft,
  InputFileRejection,
} from '@/components/input-draft/draft-state';
import { showsImageCount } from '@/components/input-draft/draft-state';
import { Button } from '@/components/ui/button';
import type { TranslationKey } from '@/lib/i18n';
import type { GenerateMode } from '@/lib/routes';

import { InputImageViewer, type InputImageAction } from './input-image-viewer';
import screen from './generate-screen.module.css';
import styles from './prompt-composer.module.css';

export type { InputImageAction };

export type PromptComposerProps = {
  mode: GenerateMode;
  prompt: string;
  draft: Pick<InputDraft, 'images' | 'mainKey' | 'annotations' | 'flash'>;
  rejections: readonly InputFileRejection[];
  /** Image-to-image only: why Generate is unavailable right now. */
  blocker: InputBlocker | null;
  maxImages: number;
  submitting: boolean;
  onPromptChange: (value: string) => void;
  onClear: () => void;
  onSubmit: () => void;
  onAddFiles: (files: File[]) => void;
  /** Resolves false when the user cancelled (e.g. kept the annotations). */
  onImageAction: (action: InputImageAction) => boolean | Promise<boolean>;
  /** A repeat-add highlight finished; `nonce` identifies which one. */
  onFlashEnd: (nonce: number) => void;
};

/** A highlight lasts one animation; this also ends it when motion is reduced. */
const FLASH_FALLBACK_MS = 1_200;

const INPUT_ACCEPT = 'image/png,image/jpeg,image/webp';

const BLOCKER_KEYS = {
  empty: 'generate.input.blockEmpty',
  uploading: 'generate.input.blockUploading',
  failed: 'generate.input.blockFailed',
  'too-many': 'generate.input.blockTooMany',
} as const satisfies Record<InputBlocker['reason'], TranslationKey>;

function draggedFiles(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files');
}

function InputImageCard({
  image,
  main,
  annotationCount,
  flashNonce,
  onFlashEnd,
  onOpen,
  onInsertNumber,
  onAction,
}: {
  image: DraftImage;
  main: boolean;
  annotationCount: number;
  flashNonce: number | null;
  onFlashEnd: (nonce: number) => void;
  onOpen: () => void;
  onInsertNumber: () => void;
  onAction: (action: InputImageAction) => void;
}) {
  const { t } = useLocale();
  React.useEffect(() => {
    if (flashNonce === null) return;
    const timer = window.setTimeout(() => onFlashEnd(flashNonce), FLASH_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [flashNonce, onFlashEnd]);
  const label = t('generate.input.number', { number: image.number });
  const failed = image.status === 'failed';
  const unavailable = image.status === 'unavailable';
  const status = failed
    ? t('generate.input.failed')
    : unavailable
      ? t('generate.input.unavailableShort')
      : image.status === 'uploading'
        ? t('generate.input.uploading')
        : null;
  const action = failed ? label : t('generate.input.openImage', { number: image.number });
  const name = [action, main ? t('generate.input.main') : null, status].filter(Boolean).join(' · ');
  const hint = unavailable ? t('generate.input.unavailable', { number: image.number }) : status;

  return (
    <li className={styles.card} data-status={image.status}>
      <button
        type="button"
        className={styles.cardImage}
        aria-label={name}
        title={hint ?? undefined}
        onClick={() => (failed ? onAction({ type: 'retry', key: image.key }) : onOpen())}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image.previewUrl} alt="" draggable={false} />
      </button>
      <button
        type="button"
        className={styles.cardNumber}
        title={t('generate.input.insertNumber', { number: image.number })}
        aria-label={t('generate.input.insertNumber', { number: image.number })}
        // Keep the caret where the user left it in the prompt.
        onMouseDown={(event) => event.preventDefault()}
        onClick={onInsertNumber}
      >
        {image.number}
      </button>
      {main ? <span className={styles.mainDot} aria-hidden="true" /> : null}
      {main && annotationCount > 0 ? (
        <span
          className={styles.annotationMark}
          aria-label={t('generate.input.annotationCount', { count: annotationCount })}
        >
          <Pencil aria-hidden="true" />
          {annotationCount}
        </span>
      ) : null}
      {image.status === 'uploading' ? <span className={styles.progress} aria-hidden="true" /> : null}
      {failed || unavailable ? <span className={styles.failMark} aria-hidden="true">!</span> : null}
      {flashNonce !== null ? (
        <span
          key={flashNonce}
          className={styles.flash}
          aria-hidden="true"
          onAnimationEnd={() => onFlashEnd(flashNonce)}
        />
      ) : null}
      <button
        type="button"
        className={styles.cardRemove}
        aria-label={`${t('generate.input.remove')} ${label}`}
        title={t('generate.input.remove')}
        onClick={() => onAction({ type: 'remove', key: image.key })}
      >
        <X aria-hidden="true" />
      </button>
    </li>
  );
}

export function PromptComposer({
  mode,
  prompt,
  draft,
  rejections,
  blocker,
  maxImages,
  submitting,
  onPromptChange,
  onClear,
  onSubmit,
  onAddFiles,
  onImageAction,
  onFlashEnd,
}: PromptComposerProps) {
  const { locale, t } = useLocale();
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const dragDepth = React.useRef(0);
  const [dropping, setDropping] = React.useState(false);
  const [viewingKey, setViewingKey] = React.useState<string | null>(null);
  const reasonId = React.useId();
  const showCards = mode === 'image-to-image' && draft.images.length > 0;
  const reason = blocker ? t(BLOCKER_KEYS[blocker.reason], { max: maxImages }) : null;
  const imageCount = draft.images.length;

  React.useEffect(() => {
    if (viewingKey && !draft.images.some((image) => image.key === viewingKey)) setViewingKey(null);
  }, [draft.images, viewingKey]);

  const insertNumber = React.useCallback(
    (number: number) => {
      const text = t('generate.input.number', { number });
      const textarea = textareaRef.current;
      const start = textarea?.selectionStart ?? prompt.length;
      const end = textarea?.selectionEnd ?? prompt.length;
      onPromptChange(prompt.slice(0, start) + text + prompt.slice(end));
      requestAnimationFrame(() => {
        textarea?.focus();
        textarea?.setSelectionRange(start + text.length, start + text.length);
      });
    },
    [onPromptChange, prompt, t],
  );

  const submit = React.useCallback(() => {
    if (!blocker && !submitting) onSubmit();
  }, [blocker, onSubmit, submitting]);

  return (
    <div
      className={screen.promptCard}
      onDragEnter={(event) => {
        if (!draggedFiles(event)) return;
        dragDepth.current += 1;
        setDropping(true);
      }}
      onDragOver={(event) => {
        if (!draggedFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(event) => {
        if (!draggedFiles(event)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDropping(false);
      }}
      onDrop={(event) => {
        if (!draggedFiles(event)) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDropping(false);
        onAddFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <div className={screen.promptHead}>
        <label htmlFor="generation-prompt">{t('generate.promptLabel')}</label>
        <span className={screen.promptCount}>
          {t('generate.promptCount', { count: prompt.length })}
        </span>
      </div>

      <div className={styles.field} data-dropping={dropping || undefined}>
        {showCards ? (
          <ul className={styles.cards} aria-label={t('generate.mode.imageToImage')}>
            {draft.images.map((image) => (
              <InputImageCard
                key={image.key}
                image={image}
                main={image.key === draft.mainKey}
                annotationCount={draft.annotations.length}
                flashNonce={draft.flash?.key === image.key ? draft.flash.nonce : null}
                onFlashEnd={onFlashEnd}
                onOpen={() => setViewingKey(image.key)}
                onInsertNumber={() => insertNumber(image.number)}
                onAction={(action) => void onImageAction(action)}
              />
            ))}
          </ul>
        ) : null}
        <textarea
          ref={textareaRef}
          id="generation-prompt"
          rows={5}
          value={prompt}
          placeholder={t('generate.promptPlaceholder')}
          onChange={(event) => onPromptChange(event.target.value)}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (files.length === 0) return;
            event.preventDefault();
            onAddFiles(files);
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
        />
      </div>

      {rejections.length > 0 ? (
        <p className={styles.rejections} role="alert">
          {rejections
            .map((item) =>
              t(item.reason === 'format' ? 'generate.input.rejectFormat' : 'generate.input.rejectSize', {
                name: item.fileName,
              }),
            )
            .join(locale === 'en' ? '; ' : '；')}
        </p>
      ) : null}

      <div className={screen.promptFoot}>
        <button
          type="button"
          className={screen.iconBtn}
          aria-label={t('generate.input.add')}
          title={t('generate.input.add')}
          onClick={() => fileRef.current?.click()}
        >
          <Plus aria-hidden="true" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept={INPUT_ACCEPT}
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (files.length > 0) onAddFiles(files);
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={submitting || prompt.length === 0}
          onClick={onClear}
        >
          {t('generate.clear')}
        </Button>
        {mode === 'image-to-image' && showsImageCount(imageCount, maxImages) ? (
          <span
            className={styles.imageCount}
            data-over={imageCount > maxImages || undefined}
            aria-label={t('generate.input.imageCount', { count: imageCount, max: maxImages })}
          >
            {imageCount}/{maxImages}
          </span>
        ) : null}
        <span className={styles.submit}>
          <Button
            type="button"
            size="sm"
            aria-disabled={blocker ? true : undefined}
            aria-describedby={reason ? reasonId : undefined}
            disabled={submitting}
            onClick={submit}
          >
            {t(submitting ? 'generate.submitting' : 'generate.submit')}
          </Button>
          {reason ? (
            <span id={reasonId} role="tooltip" className={styles.reason}>
              {reason}
            </span>
          ) : null}
        </span>
      </div>

      {viewingKey ? (
        <InputImageViewer
          images={draft.images}
          mainKey={draft.mainKey}
          annotationCount={draft.annotations.length}
          activeKey={viewingKey}
          onActiveChange={setViewingKey}
          onClose={() => setViewingKey(null)}
          onAction={(action) => {
            // Leave the viewer only once the action really happened.
            void Promise.resolve(onImageAction(action)).then((done) => {
              if (done && action.type === 'edit') setViewingKey(null);
            });
          }}
        />
      ) : null}
    </div>
  );
}
