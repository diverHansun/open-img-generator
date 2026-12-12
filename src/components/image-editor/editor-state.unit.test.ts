import { describe, expect, it } from 'vitest';

import type { Annotation } from '@/lib/image-edit/contract';
import type { GenerationView } from '@/lib/web-client';

import {
  BEFORE_KEY,
  annotationsLostOnClose,
  annotationsOn,
  createEditorState,
  editorReducer,
  versionCells,
  type EditorAction,
} from './editor-state';

const before = { id: 'u1', url: '/api/uploads/u1', width: 10, height: 10, source: 'uploaded' as const };
const mark = (comment: string): Annotation => ({ kind: 'point', x: 0.5, y: 0.5, comment });
const target = { provider: 'openai' as const, model: 'gpt-image-2.6-sunburst' };

function view(status: 'running' | 'completed' | 'failed', images: string[] = []): GenerationView {
  return {
    id: 'g1', sessionId: 's', projectId: 'p', prompt: 'p', status, createdAt: '', updatedAt: '', inputs: [],
    jobs: [{
      id: 'j1', provider: 'openai', model: target.model, status,
      ...(status === 'failed' ? { error: { code: 'INVALID_REQUEST', message: 'x', retryable: false } } : {}),
    }],
    images: images.map((id, index) => ({
      id, jobId: 'j1', index, url: `/api/images/${id}`, width: 10, height: 10, favorited: false,
      availability: 'available', removedAt: null,
    })),
  };
}

function run(...actions: EditorAction[]) {
  return actions.reduce(editorReducer, createEditorState(before, [mark('draft')]));
}

const submit = (annotations: Annotation[]): EditorAction => ({
  type: 'submitted',
  submission: { generationId: 'g1', targets: [target], count: 2, mainKey: BEFORE_KEY, annotations, prompt: 'keep' },
});

describe('editor versions', () => {
  it('shows only 修改前 before anything was generated', () => {
    expect(versionCells(run()).map((cell) => cell.key)).toEqual([BEFORE_KEY]);
  });

  it('clears the canvas on submit and fills model × count placeholders', () => {
    const state = run(submit([mark('draft')]));
    expect(state.canvas.items).toEqual([]);
    expect(versionCells(state).map((cell) => cell.kind)).toEqual(['image', 'pending', 'pending']);
    const done = editorReducer(state, { type: 'snapshot', view: view('running', ['img-a']) });
    expect(versionCells(done).map((cell) => cell.kind)).toEqual(['image', 'image', 'pending']);
  });

  it('keeps each version its own annotations when switching', () => {
    let state = run(submit([]), { type: 'snapshot', view: view('completed', ['img-a']) });
    state = editorReducer(state, { type: 'canvas', action: { type: 'add', item: mark('on before') } });
    state = editorReducer(state, { type: 'select', key: 'img-a' });
    expect(state.currentKey).toBe('img-a');
    expect(state.canvas.items).toEqual([]);
    state = editorReducer(state, { type: 'canvas', action: { type: 'add', item: mark('on a') } });
    state = editorReducer(state, { type: 'select', key: BEFORE_KEY });
    expect(state.canvas.items).toEqual([mark('on before')]);
    expect(annotationsOn(state, 'img-a')).toEqual([mark('on a')]);
  });

  it('cannot select a version that is still running or failed', () => {
    const state = run(submit([]));
    const pendingKey = versionCells(state)[1]!.key;
    expect(editorReducer(state, { type: 'select', key: pendingKey })).toBe(state);
  });

  it('restores a failed submission onto the version it was drawn on', () => {
    let state = run(submit([mark('sent')]), { type: 'snapshot', view: view('failed') });
    expect(versionCells(state).map((cell) => cell.kind)).toEqual(['image', 'failed']);
    state = editorReducer(state, { type: 'canvas', action: { type: 'add', item: mark('newer') } });
    state = editorReducer(state, { type: 'restore', generationId: 'g1' });
    expect(state.currentKey).toBe(BEFORE_KEY);
    expect(state.canvas.items).toEqual([mark('sent')]);
    // Restoring is one undoable step.
    expect(editorReducer(state, { type: 'canvas', action: { type: 'undo' } }).canvas.items).toEqual([mark('newer')]);
  });

  it('offers 恢复标注 only when the failed request carried annotations', () => {
    const failedCell = (annotations: Annotation[]) =>
      versionCells(run(submit(annotations), { type: 'snapshot', view: view('failed') }))[1];
    expect(failedCell([mark('sent')])).toMatchObject({ kind: 'failed', restorable: true });
    // Nothing was sent: restoring would only wipe the current canvas.
    expect(failedCell([])).toMatchObject({ kind: 'failed', restorable: false });
  });
});

describe('closing the editor', () => {
  const twoVersions = () => {
    // 修改前 carries the draft's mark; a finished version r1 gets its own.
    let state = run(submit([]), { type: 'snapshot', view: view('completed', ['img-a']) });
    state = editorReducer(state, { type: 'canvas', action: { type: 'add', item: mark('on before') } });
    state = editorReducer(state, { type: 'select', key: 'img-a' });
    return editorReducer(state, { type: 'canvas', action: { type: 'add', item: mark('on r1') } });
  };

  it('entry A counts annotations on every version, not just the current one', () => {
    let state = twoVersions();
    state = editorReducer(state, { type: 'select', key: BEFORE_KEY });
    expect(annotationsLostOnClose(state, null)).toEqual({ count: 2, changed: true });
  });

  it('entry B warns about marks left on another version even when back on the saved one', () => {
    let state = twoVersions();
    state = editorReducer(state, { type: 'select', key: BEFORE_KEY });
    const saved = { key: BEFORE_KEY, items: [mark('on before')] };
    // 修改前 matches what 完成 saved; r1's mark would be lost silently.
    expect(annotationsLostOnClose(state, saved)).toEqual({ count: 1, changed: true });
    // Nothing else anywhere: closing is safe.
    const clean = createEditorState(before, [mark('on before')]);
    expect(annotationsLostOnClose(clean, saved)).toEqual({ count: 0, changed: false });
  });

  it('entry B notices deletions of saved marks', () => {
    const state = editorReducer(createEditorState(before, [mark('a')]), {
      type: 'canvas',
      action: { type: 'clear' },
    });
    expect(annotationsLostOnClose(state, { key: BEFORE_KEY, items: [mark('a')] })).toEqual({ count: 0, changed: true });
  });
});
