'use client';

import * as React from 'react';
import { Edit3 } from 'lucide-react';

import { useLocale } from '@/components/i18n/locale-provider';
import { Input } from '@/components/ui/input';
import { PROJECT_TITLE_MAX_LENGTH, normalizeProjectTitle } from '@/lib/project-title';

import styles from './workspace-shell.module.css';

export type WorkspaceRenameDecision =
  | { kind: 'cancel' }
  | { kind: 'empty' }
  | { kind: 'save'; title: string };

/** What committing a rename draft should do; the API applies the same title rule. */
export function decideWorkspaceRename(
  draft: string,
  current: string,
): WorkspaceRenameDecision {
  if (draft.trim().length === 0) return { kind: 'empty' };
  const title = normalizeProjectTitle(draft);
  if (title === null || title === current) return { kind: 'cancel' };
  return { kind: 'save', title };
}

/**
 * What a key does in the rename field. While a save is out, Escape cannot
 * cancel it: the request would land anyway and overwrite the restored name.
 */
export function renameKeyAction(
  key: string,
  saving: boolean,
): 'commit' | 'cancel' | null {
  if (key === 'Enter') return 'commit';
  if (key === 'Escape') return saving ? null : 'cancel';
  return null;
}

/**
 * The sidebar workspace name. A light pencil appears on hover or focus; the
 * name then edits in place: Enter or blur saves, Escape restores.
 */
export function WorkspaceTitle({
  title,
  editable,
  onRename,
}: {
  title: string;
  editable: boolean;
  onRename: (title: string) => Promise<boolean>;
}) {
  const { t } = useLocale();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(title);
  const [saving, setSaving] = React.useState(false);
  const [message, setMessage] = React.useState<'workspace.nameRequired' | 'workspace.renameError' | null>(null);
  const savingRef = React.useRef(false);
  // Guards late blur events from an input that is already closing.
  const editingRef = React.useRef(false);
  const editButton = React.useRef<HTMLButtonElement>(null);
  const restoreFocus = React.useRef(false);
  const messageId = React.useId();

  React.useEffect(() => {
    if (message !== 'workspace.renameError') return;
    const timer = window.setTimeout(() => setMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);

  React.useEffect(() => {
    if (editing || !restoreFocus.current) return;
    restoreFocus.current = false;
    editButton.current?.focus({ preventScroll: true });
  }, [editing]);

  const begin = () => {
    setDraft(title);
    setMessage(null);
    editingRef.current = true;
    setEditing(true);
  };

  const finish = (refocus: boolean) => {
    editingRef.current = false;
    restoreFocus.current = refocus;
    setEditing(false);
  };

  const commit = async (via: 'enter' | 'blur') => {
    if (!editingRef.current || savingRef.current) return;
    const decision = decideWorkspaceRename(draft, title);
    if (decision.kind === 'empty') {
      // Enter keeps the field open with a hint; leaving it restores the name.
      if (via === 'enter') {
        setMessage('workspace.nameRequired');
      } else {
        setMessage(null);
        finish(false);
      }
      return;
    }
    if (decision.kind === 'cancel') {
      finish(via === 'enter');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const saved = await onRename(decision.title);
      setMessage(saved ? null : 'workspace.renameError');
      finish(via === 'enter');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const hint = message ? (
    <p id={messageId} className={styles.workspaceTitleHint} role="status">
      {t(message)}
    </p>
  ) : null;

  if (editing) {
    return (
      <div className={styles.workspaceTitleRow}>
        <Input
          className={styles.workspaceTitleInput}
          aria-label={t('workspace.rename')}
          aria-invalid={message === 'workspace.nameRequired' || undefined}
          aria-describedby={message ? messageId : undefined}
          aria-busy={saving || undefined}
          autoFocus
          value={draft}
          maxLength={PROJECT_TITLE_MAX_LENGTH}
          readOnly={saving}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setDraft(event.target.value);
            if (message === 'workspace.nameRequired') setMessage(null);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {
              // Handled here even while saving, so nothing outside reacts to it.
              event.preventDefault();
              event.stopPropagation();
            }
            const action = renameKeyAction(event.key, savingRef.current);
            if (action === 'commit') {
              event.preventDefault();
              void commit('enter');
            } else if (action === 'cancel') {
              setMessage(null);
              finish(true);
            }
          }}
          onBlur={() => void commit('blur')}
        />
        {hint}
      </div>
    );
  }

  return (
    <div className={styles.workspaceTitleRow}>
      <div className={styles.workspaceTitle}>
        <span title={title}>{title}</span>
        {editable ? (
          <button
            type="button"
            ref={editButton}
            className={styles.workspaceTitleEdit}
            aria-label={t('workspace.rename')}
            title={t('workspace.rename')}
            onClick={begin}
          >
            <Edit3 aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {hint}
    </div>
  );
}
