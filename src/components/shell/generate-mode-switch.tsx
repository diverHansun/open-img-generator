'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';

import { useLocale } from '@/components/i18n/locale-provider';
import { useInputDraft } from '@/components/input-draft/input-draft-provider';
import { parseGenerateMode } from '@/lib/routes';

import styles from './workspace-shell.module.css';

/** The breadcrumb's last segment on Generate: text-to-image or image-to-image. */
export function GenerateModeSwitch() {
  const { t } = useLocale();
  const { mode, setMode } = useInputDraft();
  const pointer = React.useRef(false);
  return (
    <label className={styles.modeSwitch}>
      <span className="sr-only">{t('generate.mode.label')}</span>
      <select
        value={mode}
        onChange={(event) => setMode(parseGenerateMode(event.target.value))}
        // Chromium shows :focus-visible on a clicked select; the ring is for keyboard focus only.
        onPointerDown={(event) => {
          pointer.current = event.button === 0;
          if (pointer.current && document.activeElement === event.currentTarget) {
            event.currentTarget.dataset.pointer = '';
          }
        }}
        onFocus={(event) => {
          if (pointer.current) event.currentTarget.dataset.pointer = '';
        }}
        onPointerUp={() => { pointer.current = false; }}
        onPointerCancel={() => { pointer.current = false; }}
        onBlur={(event) => {
          pointer.current = false;
          delete event.currentTarget.dataset.pointer;
        }}
      >
        <option value="text-to-image">{t('generate.mode.textToImage')}</option>
        <option value="image-to-image">{t('generate.mode.imageToImage')}</option>
      </select>
      <ChevronDown aria-hidden="true" />
    </label>
  );
}
