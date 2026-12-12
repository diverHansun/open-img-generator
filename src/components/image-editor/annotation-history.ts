import {
  ANNOTATION_FORMAT_VERSION,
  ANNOTATION_LIMITS as limits,
  normalizeAnnotationComment,
  type Annotation,
} from '@/lib/image-edit/contract';

/** Canvas annotations with undo and redo. Clearing is one undoable step. */
export type AnnotationHistory = {
  items: Annotation[];
  past: Annotation[][];
  future: Annotation[][];
};

export type AnnotationHistoryAction =
  | { type: 'add'; item: Annotation }
  | { type: 'update'; index: number; item: Annotation }
  | { type: 'remove'; index: number }
  | { type: 'clear' }
  | { type: 'undo' }
  | { type: 'redo' }
  /** Undoable replacement, e.g. restoring the annotations of a failed version. */
  | { type: 'replace'; items: Annotation[] }
  /** A fresh history, e.g. after switching versions. */
  | { type: 'reset'; items: Annotation[] };

const MAX_HISTORY = 100;

export function createAnnotationHistory(items: readonly Annotation[] = []): AnnotationHistory {
  return { items: [...items], past: [], future: [] };
}

function commit(history: AnnotationHistory, items: Annotation[]): AnnotationHistory {
  return { items, past: [...history.past, history.items].slice(-MAX_HISTORY), future: [] };
}

export function annotationHistoryReducer(
  history: AnnotationHistory,
  action: AnnotationHistoryAction,
): AnnotationHistory {
  switch (action.type) {
    case 'add':
      return commit(history, [...history.items, action.item]);
    case 'update':
      if (!history.items[action.index]) return history;
      return commit(history, history.items.map((item, index) => (index === action.index ? action.item : item)));
    case 'remove':
      if (!history.items[action.index]) return history;
      return commit(history, history.items.filter((_, index) => index !== action.index));
    case 'clear':
      return history.items.length === 0 ? history : commit(history, []);
    case 'replace':
      return commit(history, [...action.items]);
    case 'undo': {
      const previous = history.past.at(-1);
      if (!previous) return history;
      return { items: previous, past: history.past.slice(0, -1), future: [history.items, ...history.future] };
    }
    case 'redo': {
      const [next, ...future] = history.future;
      if (!next) return history;
      return { items: next, past: [...history.past, history.items], future };
    }
    case 'reset':
      return createAnnotationHistory(action.items);
  }
}

function commentLength(item: Annotation): number {
  return normalizeAnnotationComment(item.comment ?? '').length;
}

function pointCount(item: Annotation): number {
  return item.kind === 'brush' ? item.strokes.reduce((sum, stroke) => sum + stroke.points.length / 2, 0) : 0;
}

/**
 * What one annotation may still use, given the others on the canvas. The
 * server enforces the same limits from the same constants.
 */
export function annotationRoom(items: readonly Annotation[], editingIndex: number | null = null) {
  const others = items.filter((_, index) => index !== editingIndex);
  const usedComments = others.reduce((sum, item) => sum + commentLength(item), 0);
  const usedPoints = others.reduce((sum, item) => sum + pointCount(item), 0);
  return {
    canAdd: editingIndex !== null || items.length < limits.items,
    comment: Math.max(0, Math.min(limits.commentLength, limits.totalCommentLength - usedComments)),
    points: Math.max(0, limits.totalPoints - usedPoints),
  };
}

export type AnnotationProblem = 'items' | 'comment' | 'comments' | 'strokes' | 'points' | 'size';

/** The first limit a set breaks, or null; used to block Generate before the server would. */
export function annotationProblem(items: readonly Annotation[]): AnnotationProblem | null {
  if (items.length > limits.items) return 'items';
  if (items.some((item) => commentLength(item) > limits.commentLength)) return 'comment';
  if (items.reduce((sum, item) => sum + commentLength(item), 0) > limits.totalCommentLength) return 'comments';
  if (items.some((item) => item.kind === 'brush' && item.strokes.length > limits.strokesPerBrush)) return 'strokes';
  if (items.reduce((sum, item) => sum + pointCount(item), 0) > limits.totalPoints) return 'points';
  const json = JSON.stringify({ version: ANNOTATION_FORMAT_VERSION, items });
  if (new TextEncoder().encode(json).length > limits.jsonBytes) return 'size';
  return null;
}

/** Points and boxes need a comment; a brush stroke may stand alone. */
export function keepsAnnotation(item: Annotation): boolean {
  return item.kind === 'brush' || normalizeAnnotationComment(item.comment).length > 0;
}

export function withComment(item: Annotation, comment: string): Annotation {
  const normalized = normalizeAnnotationComment(comment);
  if (item.kind !== 'brush') return { ...item, comment: normalized };
  const { comment: _previous, ...brush } = item;
  return normalized ? { ...brush, comment: normalized } : brush;
}

export function sameAnnotations(left: readonly Annotation[], right: readonly Annotation[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Annotations that are new or changed compared with a saved set; deletions are not counted. */
export function unsavedCount(items: readonly Annotation[], saved: readonly Annotation[]): number {
  const kept = new Set(saved.map((item) => JSON.stringify(item)));
  return items.filter((item) => !kept.has(JSON.stringify(item))).length;
}

export type BrushStart = 'draw' | 'open-hit' | 'limit-items' | 'limit-strokes';

/**
 * What a brush press does. Extending the open brush is refused at 50 strokes
 * right away; a new brush is refused at 20 annotations, but the press can
 * still open the mark under it so it stays editable and deletable.
 */
export function brushStart({
  extendsBrush,
  strokes,
  canAdd,
  hit,
}: {
  extendsBrush: boolean;
  strokes: number;
  canAdd: boolean;
  hit: number | null;
}): BrushStart {
  if (extendsBrush) return strokes >= limits.strokesPerBrush ? 'limit-strokes' : 'draw';
  if (canAdd) return 'draw';
  return hit !== null ? 'open-hit' : 'limit-items';
}
