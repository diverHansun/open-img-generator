import { describe, expect, it } from 'vitest';

import { ANNOTATION_LIMITS, type Annotation } from '@/lib/image-edit/contract';

import {
  annotationHistoryReducer,
  annotationProblem,
  annotationRoom,
  brushStart,
  createAnnotationHistory,
  keepsAnnotation,
  unsavedCount,
  withComment,
  type AnnotationHistoryAction,
} from './annotation-history';

const point = (comment: string): Annotation => ({ kind: 'point', x: 0.5, y: 0.5, comment });

function run(...actions: AnnotationHistoryAction[]) {
  return actions.reduce(annotationHistoryReducer, createAnnotationHistory());
}

describe('annotation history', () => {
  it('undoes and redoes adds, edits, removals and a clear', () => {
    let history = run(
      { type: 'add', item: point('a') },
      { type: 'add', item: point('b') },
      { type: 'update', index: 0, item: point('a2') },
      { type: 'clear' },
    );
    expect(history.items).toEqual([]);
    history = annotationHistoryReducer(history, { type: 'undo' });
    expect(history.items.map((item) => item.comment)).toEqual(['a2', 'b']);
    history = annotationHistoryReducer(history, { type: 'undo' });
    expect(history.items.map((item) => item.comment)).toEqual(['a', 'b']);
    history = annotationHistoryReducer(history, { type: 'redo' });
    expect(history.items.map((item) => item.comment)).toEqual(['a2', 'b']);
    // A new edit drops the redo branch.
    history = annotationHistoryReducer(history, { type: 'remove', index: 1 });
    expect(history.future).toEqual([]);
    expect(history.items.map((item) => item.comment)).toEqual(['a2']);
  });

  it('starts a fresh history on reset but keeps replace undoable', () => {
    const replaced = annotationHistoryReducer(run({ type: 'add', item: point('a') }), {
      type: 'replace',
      items: [point('r')],
    });
    expect(annotationHistoryReducer(replaced, { type: 'undo' }).items).toEqual([point('a')]);
    const reset = annotationHistoryReducer(replaced, { type: 'reset', items: [] });
    expect(reset).toEqual({ items: [], past: [], future: [] });
  });

  it('keeps empty points and boxes out but lets a brush stand alone', () => {
    expect(keepsAnnotation(point('  '))).toBe(false);
    expect(keepsAnnotation({ kind: 'brush', strokeWidth: 0.01, strokes: [{ points: [0, 0] }] })).toBe(true);
    expect(withComment(point(''), ' line\nbreak ')).toEqual(point('line break'));
    expect(withComment({ kind: 'brush', strokeWidth: 0.01, strokes: [], comment: 'x' }, ' ')).not.toHaveProperty('comment');
  });

  it('reports the room left under the shared limits', () => {
    const full = Array.from({ length: ANNOTATION_LIMITS.items }, () => point('x'.repeat(200)));
    expect(annotationRoom(full).canAdd).toBe(false);
    expect(annotationRoom(full, 0).canAdd).toBe(true);
    // Editing one of twenty 200-character comments: 4,000 − 19 × 200 = 200 left.
    expect(annotationRoom(full, 0).comment).toBe(200);
    expect(annotationRoom([point('x'.repeat(3_800))]).comment).toBe(200);
    expect(annotationRoom([{ kind: 'brush', strokeWidth: 0.01, strokes: [{ points: [0, 0, 1, 1] }] }]).points)
      .toBe(ANNOTATION_LIMITS.totalPoints - 2);
  });

  it('names the first broken limit before the server would', () => {
    expect(annotationProblem([point('ok')])).toBeNull();
    expect(annotationProblem(Array.from({ length: 21 }, () => point('x')))).toBe('items');
    expect(annotationProblem([point('x'.repeat(501))])).toBe('comment');
    expect(annotationProblem(Array.from({ length: 9 }, () => point('x'.repeat(500))))).toBe('comments');
    expect(annotationProblem([{
      kind: 'brush', strokeWidth: 0.01, strokes: Array.from({ length: 51 }, () => ({ points: [0, 0] })),
    }])).toBe('strokes');
  });

  it('counts only new or changed annotations as unsaved', () => {
    expect(unsavedCount([point('a'), point('b2'), point('c')], [point('a'), point('b')])).toBe(2);
    expect(unsavedCount([point('a')], [point('a'), point('b')])).toBe(0);
  });

  it('lets a full canvas still open existing marks with the brush and stops the 51st stroke at once', () => {
    expect(brushStart({ extendsBrush: false, strokes: 0, canAdd: false, hit: 3 })).toBe('open-hit');
    expect(brushStart({ extendsBrush: false, strokes: 0, canAdd: false, hit: null })).toBe('limit-items');
    expect(brushStart({ extendsBrush: false, strokes: 0, canAdd: true, hit: 3 })).toBe('draw');
    expect(brushStart({ extendsBrush: true, strokes: ANNOTATION_LIMITS.strokesPerBrush, canAdd: false, hit: null }))
      .toBe('limit-strokes');
    expect(brushStart({ extendsBrush: true, strokes: 49, canAdd: false, hit: null })).toBe('draw');
  });
});
