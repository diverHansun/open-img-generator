import { describe, expect, it } from 'vitest';

import { ANNOTATION_LIMITS, type Annotation } from '@/lib/image-edit/contract';

import {
  annotationHistoryReducer,
  annotationProblem,
  addBrushStroke,
  annotationRoom,
  createAnnotationHistory,
  keepsAnnotation,
  strokeTarget,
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

  it('joins same-colour strokes into one doodle, but undoes and redoes them one stroke at a time', () => {
    const stroke = (x: number) => ({ points: [x, 0.5] });
    const draw = (x: number, color: 'red' | 'blue') => ({ type: 'stroke' as const, stroke: stroke(x), color, strokeWidth: 0.008 });
    let history = run(draw(0.1, 'red'), draw(0.2, 'red'), draw(0.3, 'blue'), draw(0.4, 'red'));
    // A colour change starts a new doodle, so drawing order (and overlap) is kept.
    expect(history.items).toEqual([
      { kind: 'brush', strokeWidth: 0.008, color: 'red', strokes: [stroke(0.1), stroke(0.2)] },
      { kind: 'brush', strokeWidth: 0.008, color: 'blue', strokes: [stroke(0.3)] },
      { kind: 'brush', strokeWidth: 0.008, color: 'red', strokes: [stroke(0.4)] },
    ]);
    history = annotationHistoryReducer(history, { type: 'undo' });
    history = annotationHistoryReducer(history, { type: 'undo' });
    history = annotationHistoryReducer(history, { type: 'undo' });
    expect(history.items).toEqual([{ kind: 'brush', strokeWidth: 0.008, color: 'red', strokes: [stroke(0.1)] }]);
    history = annotationHistoryReducer(history, { type: 'redo' });
    expect(history.items[0]).toMatchObject({ strokes: [stroke(0.1), stroke(0.2)] });
  });

  it('splits custom colours at 50 strokes and restores the last stroke on redo', () => {
    const draw = { type: 'stroke', color: '#EC4899', strokeWidth: 0.008 } as const;
    const history = run(...Array.from({ length: 51 }, () => ({ ...draw, stroke: { points: [0.1, 0.5] } })));
    expect(history.items.map(item => item.kind === 'brush' && item.strokes.length)).toEqual([50, 1]);
    const undone = annotationHistoryReducer(history, { type: 'undo' });
    expect(undone.items).toHaveLength(1);
    expect(annotationHistoryReducer(undone, { type: 'redo' }).items).toEqual(history.items);
  });

  it('starts a new doodle after a note, a full doodle or a commented brush, and stops at the item limit', () => {
    const doodle = (strokes: number, extra: object = {}): Annotation =>
      ({ kind: 'brush', strokeWidth: 0.008, color: 'red', strokes: Array.from({ length: strokes }, () => ({ points: [0, 0] })), ...extra });
    expect(strokeTarget([doodle(1)], 'red', 0.008)).toBe('extend');
    expect(strokeTarget([doodle(1), point('n')], 'red', 0.008)).toBe('new');
    expect(strokeTarget([doodle(ANNOTATION_LIMITS.strokesPerBrush)], 'red', 0.008)).toBe('new');
    expect(strokeTarget([doodle(1, { comment: 'old' })], 'red', 0.008)).toBe('new');
    // A brush saved before colours existed is not extended by a red stroke.
    expect(strokeTarget([{ kind: 'brush', strokeWidth: 0.008, strokes: [{ points: [0, 0] }] }], 'red', 0.008)).toBe('new');
    const full = Array.from({ length: ANNOTATION_LIMITS.items }, () => point('x'));
    expect(strokeTarget(full, 'red', 0.008)).toBe('full');
    expect(addBrushStroke(full, { points: [0, 0] }, 'red', 0.008)).toBe(full);
    const history = annotationHistoryReducer(createAnnotationHistory(full), {
      type: 'stroke', stroke: { points: [0, 0] }, color: 'red', strokeWidth: 0.008,
    });
    expect(history.past).toEqual([]);
    // Same-colour strokes still fit on a full canvas when they join the last doodle.
    expect(strokeTarget([...full.slice(1), doodle(3)], 'red', 0.008)).toBe('extend');
  });
});
