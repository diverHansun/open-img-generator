'use client';

import * as React from 'react';
import { ImagePlus, LoaderCircle, Pencil } from 'lucide-react';

import { useLocale } from '@/components/i18n/locale-provider';
import type { GeneratedImageRef } from '@/components/input-draft/draft-state';
import { useInputDraft } from '@/components/input-draft/input-draft-provider';
import { useGeneratedImageActions } from '@/components/input-draft/use-generated-image-actions';

import styles from './generated-image-actions.module.css';

/**
 * W3: the only way from a generated image into image-to-image or the editor.
 * Result cards never carry these; the preview does.
 */
export function GeneratedImageActions({
  image,
  projectId,
  sessionId,
  onDone,
}: {
  image: GeneratedImageRef;
  /** Inputs must come from the draft's project; other projects get no bar. */
  projectId: string;
  sessionId: string;
  /** Closes the preview once the image is handed over. */
  onDone: () => void;
}) {
  const { t } = useLocale();
  const draft = useInputDraft();
  const { pending, run } = useGeneratedImageActions();
  const target = { ...image, sessionId };
  if (draft.projectId !== projectId) return null;

  return (
    <div className={styles.bar} role="toolbar" aria-label={t('generate.input.useAsReference')}>
      <button
        type="button"
        disabled={pending !== null}
        aria-busy={pending === 'reference' || undefined}
        onClick={() => void run('reference', target, onDone)}
      >
        {pending === 'reference' ? (
          <LoaderCircle className={styles.spin} aria-hidden="true" />
        ) : (
          <ImagePlus aria-hidden="true" />
        )}
        {t('generate.input.useAsReference')}
      </button>
      <button
        type="button"
        disabled={pending !== null}
        aria-busy={pending === 'edit' || undefined}
        onClick={() => void run('edit', target, onDone)}
      >
        {pending === 'edit' ? (
          <LoaderCircle className={styles.spin} aria-hidden="true" />
        ) : (
          <Pencil aria-hidden="true" />
        )}
        {t('generate.input.edit')}
      </button>
    </div>
  );
}
