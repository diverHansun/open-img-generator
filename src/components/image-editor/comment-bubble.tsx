'use client';

import * as React from 'react';
import { X } from 'lucide-react';

import { useLocale } from '@/components/i18n/locale-provider';

import styles from './image-editor.module.css';

/** Room for one line; the canvas uses it to keep the bubble on screen. */
export const BUBBLE_SIZE = { width: 280, height: 38 } as const;
const REMAINING_HINT_AT = 50;

/** Escape anywhere in the bubble saves it; Enter saves from the text field. */
export function bubbleKeySaves(key: string, inTextField: boolean): boolean {
  return key === 'Escape' || (key === 'Enter' && inTextField);
}

/** Focus moving to another control (Tab, a click on the panel) saves the bubble. */
export function focusLeavesBubble(bubble: Pick<Node, 'contains'> | null, next: Node | null): boolean {
  // No next target means the window lost focus; keep the bubble as it is.
  return bubble !== null && next !== null && !bubble.contains(next);
}

/**
 * A one-line comment next to its mark. Enter or a click elsewhere saves,
 * × deletes the annotation. Empty point or box comments are dropped by the
 * canvas when the bubble closes.
 */
export function CommentBubble({
  number,
  focusKey,
  value,
  maxLength,
  position,
  error,
  bubbleRef,
  onChange,
  onCommit,
  onDelete,
}: {
  number: number;
  /** Changes when the mark grows (another brush stroke): typing goes back to the bubble. */
  focusKey: number;
  value: string;
  maxLength: number;
  position: { left: number; top: number };
  /** A reason the server gave for this annotation, shown under the input. */
  error: string | null;
  bubbleRef: React.Ref<HTMLDivElement>;
  onChange: (value: string) => void;
  onCommit: () => void;
  onDelete: () => void;
}) {
  const { t } = useLocale();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const setRoot = React.useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node;
      if (typeof bubbleRef === 'function') bubbleRef(node);
      else if (bubbleRef) (bubbleRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
    },
    [bubbleRef],
  );
  const remaining = maxLength - value.length;

  React.useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, [number, focusKey]);

  return (
    <div
      ref={setRoot}
      className={styles.bubble}
      // Escape belongs to the bubble here, not to the editor.
      data-editor-popover
      style={{ left: position.left, top: position.top, width: BUBBLE_SIZE.width }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (!bubbleKeySaves(event.key, event.target === inputRef.current)) return;
        event.preventDefault();
        event.stopPropagation();
        onCommit();
      }}
      onBlur={(event) => {
        if (focusLeavesBubble(rootRef.current, event.relatedTarget as Node | null)) onCommit();
      }}
    >
      <input
        ref={inputRef}
        value={value}
        maxLength={Math.max(value.length, maxLength)}
        placeholder={t('editor.bubblePlaceholder')}
        aria-label={t('editor.annotation', { number })}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      <button
        type="button"
        className={styles.bubbleDelete}
        aria-label={t('editor.bubbleDelete')}
        title={t('editor.bubbleDelete')}
        onClick={onDelete}
      >
        <X aria-hidden="true" />
      </button>
      {error || remaining <= REMAINING_HINT_AT ? (
        <small className={styles.bubbleNote} data-error={error ? true : undefined}>
          {error ?? t('editor.commentRemaining', { count: Math.max(0, remaining) })}
        </small>
      ) : null}
    </div>
  );
}
