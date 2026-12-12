'use client';

import * as React from 'react';

import { useLocale } from '@/components/i18n/locale-provider';
import { isRetiredModel } from '@/lib/providers/retired-models';

import styles from './retired-model-badge.module.css';

/**
 * Marks a historical model that has been retired, beside its original ID, so
 * it is clear why it can no longer be selected. Renders nothing otherwise.
 */
export function RetiredModelBadge({ provider, model }: { provider?: string; model?: string }) {
  const { t } = useLocale();
  if (!provider || !model || !isRetiredModel(provider, model)) return null;
  return (
    <small className={styles.badge} title={t('generation.modelRetiredHint')}>
      {t('generation.modelRetired')}
    </small>
  );
}
