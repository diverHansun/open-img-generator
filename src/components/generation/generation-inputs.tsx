'use client';

import * as React from 'react';
import { Pencil } from 'lucide-react';

import { useLocale } from '@/components/i18n/locale-provider';
import type { GenerationView } from '@/lib/web-client';

import styles from './generation-inputs.module.css';

type SentPromptGroup = { text: string; models: string[] };

/** One entry per distinct prompt; identical prompts across models show once. */
export function groupSentPrompts(jobs: GenerationView['jobs']): SentPromptGroup[] {
  const groups = new Map<string, string[]>();
  for (const job of jobs) {
    if (!job.sentPrompt) continue;
    groups.set(job.sentPrompt, [...(groups.get(job.sentPrompt) ?? []), job.model]);
  }
  return [...groups].map(([text, models]) => ({ text, models }));
}

/** The stored input, or the deleted placeholder when it is gone or fails to load. */
function InputThumb({ url, label }: { url: string | null; label: string }) {
  const { t } = useLocale();
  const [failed, setFailed] = React.useState(false);
  if (!url || failed) {
    return (
      <span className={styles.deleted} role="img" aria-label={label}>
        {t('generation.inputs.deleted')}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={label} loading="lazy" onError={() => setFailed(true)} />
  );
}

/**
 * W4: what an image-to-image generation was made from. Deleted inputs keep
 * their number and role; an input that failed a job is highlighted.
 */
export function GenerationInputs({ view }: { view: Pick<GenerationView, 'inputs' | 'annotations' | 'jobs'> }) {
  const { t } = useLocale();
  const inputs = [...(view.inputs ?? [])].sort((left, right) => left.number - right.number);
  if (inputs.length === 0) return null;
  const failedNumbers = new Set(
    view.jobs.flatMap((job) =>
      job.status === 'failed' && job.error?.inputNumber !== undefined ? [job.error.inputNumber] : [],
    ),
  );
  const annotationCount = view.annotations?.items.length ?? 0;
  const sent = groupSentPrompts(view.jobs);

  return (
    <section className={styles.inputs} aria-label={t('generation.inputs.title')}>
      <h3>{t('generation.inputs.title')}</h3>
      <ul className={styles.thumbs}>
        {inputs.map((input) => {
          const label = [
            t('generate.input.number', { number: input.number }),
            input.role === 'main' ? t('generate.input.main') : null,
            input.removed ? t('generation.inputs.deleted') : null,
          ].filter(Boolean).join(' · ');
          return (
            <li
              key={input.number}
              className={styles.thumb}
              data-failed={failedNumbers.has(input.number) || undefined}
              title={label}
            >
              <InputThumb url={input.removed ? null : input.url} label={label} />
              <span className={styles.number} aria-hidden="true">{input.number}</span>
              {input.role === 'main' ? <span className={styles.mainDot} aria-hidden="true" /> : null}
              {input.role === 'main' && annotationCount > 0 ? (
                <span className={styles.annotations} aria-label={t('generate.input.annotationCount', { count: annotationCount })}>
                  <Pencil aria-hidden="true" />
                  {annotationCount}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {sent.length > 0 ? (
        <details className={styles.sent}>
          <summary>{t('generation.inputs.sentPrompt')}</summary>
          {sent.map((group) => (
            <div key={group.text} className={styles.sentGroup}>
              {sent.length > 1 ? <small>{group.models.join(' · ')}</small> : null}
              <p>{group.text}</p>
            </div>
          ))}
        </details>
      ) : null}
    </section>
  );
}
