import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { LocaleProvider } from '@/components/i18n/locale-provider';

import { WorkspaceTitle, decideWorkspaceRename, renameKeyAction } from './workspace-title';

function render(editable: boolean) {
  return renderToStaticMarkup(
    createElement(
      LocaleProvider,
      null,
      createElement(WorkspaceTitle, {
        title: 'OpenAI 官方 API 实测',
        editable,
        onRename: vi.fn().mockResolvedValue(true),
      }),
    ),
  );
}

describe('workspace title rename', () => {
  it('shows the name with one light rename button once the workspace is loaded', () => {
    const html = render(true);
    expect(html).toContain('OpenAI 官方 API 实测');
    expect(html).toContain('aria-label="重命名工作区"');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).not.toContain('<input');
  });

  it('offers no rename while the workspace is still loading', () => {
    expect(render(false)).not.toContain('<button');
  });

  it('saves a trimmed new name and skips unchanged or blank drafts', () => {
    expect(decideWorkspaceRename('  Renamed  ', 'Before')).toEqual({
      kind: 'save',
      title: 'Renamed',
    });
    expect(decideWorkspaceRename(' Before ', 'Before')).toEqual({ kind: 'cancel' });
    expect(decideWorkspaceRename('   ', 'Before')).toEqual({ kind: 'empty' });
    expect(decideWorkspaceRename('x'.repeat(161), 'Before')).toEqual({ kind: 'cancel' });
  });

  it('saves on Enter, cancels on Escape, and ignores Escape while a save is out', () => {
    expect(renameKeyAction('Enter', false)).toBe('commit');
    expect(renameKeyAction('Escape', false)).toBe('cancel');
    // A pending PATCH lands regardless; leaving now would briefly show the old name.
    expect(renameKeyAction('Escape', true)).toBeNull();
    expect(renameKeyAction('Enter', true)).toBe('commit');
    expect(renameKeyAction('a', false)).toBeNull();
  });
});
