'use client';

import * as React from 'react';
import { LoaderCircle } from 'lucide-react';

import { getJobErrorMessage } from '@/components/generation/job-error';
import { useLocale } from '@/components/i18n/locale-provider';

import { BEFORE_KEY, type VersionCell } from './editor-state';
import { popoverPosition } from './geometry';
import styles from './image-editor.module.css';

/** Popover box used for placement; the CSS gives it the same width. */
const POPOVER_SIZE = { width: 220, height: 88 };
/** Long enough to cross the gap between a cell and its popover. */
const CLOSE_DELAY_MS = 160;

type FailedCell = Extract<VersionCell, { kind: 'failed' }>;

/**
 * A failed version: "!" in the strip, and on hover or focus a popover with the
 * reason and, when the request had annotations, "恢复标注". The popover is
 * fixed to the viewport so the scrolling strip never clips it.
 */
function FailedVersion({
  cell,
  narrow,
  onRestore,
}: {
  cell: FailedCell;
  narrow: boolean;
  onRestore: (generationId: string) => void;
}) {
  const { t } = useLocale();
  const popoverId = React.useId();
  const cellRef = React.useRef<HTMLButtonElement>(null);
  const timer = React.useRef<number | undefined>(undefined);
  const [position, setPosition] = React.useState<{ left: number; top: number } | null>(null);
  const message = cell.error ? getJobErrorMessage(cell.error) : null;

  const open = React.useCallback(() => {
    window.clearTimeout(timer.current);
    const node = cellRef.current;
    if (!node) return;
    const bounds = node.getBoundingClientRect();
    setPosition(popoverPosition(
      { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height },
      POPOVER_SIZE,
      { width: window.innerWidth, height: window.innerHeight },
      narrow,
    ));
  }, [narrow]);
  const closeSoon = React.useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPosition(null), CLOSE_DELAY_MS);
  }, []);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const leaveFocus = (event: React.FocusEvent) => {
    if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) closeSoon();
  };

  return (
    <>
      <button
        ref={cellRef}
        type="button"
        className={styles.versionFailed}
        aria-label={t('editor.versionFailed')}
        aria-describedby={position ? popoverId : undefined}
        aria-expanded={position !== null}
        onMouseEnter={open}
        onMouseLeave={closeSoon}
        onFocus={(event) => {
          event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          open();
        }}
        onBlur={leaveFocus}
        // Touch has no hover: a tap opens it; leaving or blurring closes it.
        onClick={open}
      >
        !
      </button>
      {position ? (
        <div
          id={popoverId}
          className={styles.versionPopover}
          style={{ left: position.left, top: position.top, width: POPOVER_SIZE.width }}
          onMouseEnter={open}
          onMouseLeave={closeSoon}
          onBlur={leaveFocus}
        >
          <span>{message ? t(message.key, message.values) : t('editor.versionFailed')}</span>
          {cell.restorable ? (
            <button type="button" onClick={() => onRestore(cell.generationId)}>
              {t('editor.restoreAnnotations')}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * "修改前" and this session's results. Hidden until something was generated.
 */
export function VersionStrip({
  cells,
  currentKey,
  narrow,
  onSelect,
  onRestore,
}: {
  cells: readonly VersionCell[];
  currentKey: string;
  /** Narrow screens lay the strip out as a row; popovers then open below. */
  narrow: boolean;
  onSelect: (key: string) => void;
  onRestore: (generationId: string) => void;
}) {
  const { t } = useLocale();
  if (cells.length < 2) return null;
  let number = 0;

  return (
    <ol className={styles.versions} aria-label={t('editor.versions')}>
      {cells.map((cell) => {
        if (cell.kind === 'image') {
          const before = cell.key === BEFORE_KEY;
          if (!before) number += 1;
          const label = before ? t('editor.before') : t('editor.version', { number });
          return (
            <li key={cell.key}>
              <button
                type="button"
                className={styles.version}
                aria-label={label}
                aria-current={cell.key === currentKey ? 'true' : undefined}
                onClick={() => onSelect(cell.key)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cell.image.url} alt="" draggable={false} />
                {before ? <span className={styles.versionTag}>{label}</span> : null}
              </button>
            </li>
          );
        }
        if (cell.kind === 'pending') {
          return (
            <li key={cell.key}>
              <span className={styles.versionWaiting} role="img" aria-label={t('editor.versionPending')}>
                <LoaderCircle className={styles.spin} aria-hidden="true" />
              </span>
            </li>
          );
        }
        return (
          <li key={cell.key}>
            <FailedVersion cell={cell} narrow={narrow} onRestore={onRestore} />
          </li>
        );
      })}
    </ol>
  );
}
