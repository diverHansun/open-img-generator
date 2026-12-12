import {
  ANNOTATION_FORMAT_VERSION,
  ANNOTATION_LIMITS as limits,
  hasMarker,
  normalizeAnnotationComment,
  type Annotation,
  type BrushStroke,
  type MarkupColor,
} from '@/lib/image-edit/contract';

/** Canvas annotations with undo and redo. Clearing is one undoable step. */
export type AnnotationHistory = {
  items: Annotation[];
  past: Annotation[][];
  future: Annotation[][];
};

export type AnnotationHistoryAction =
  | { type: 'add'; item: Annotation }
  /** One brush stroke: each is its own undo step, even when it joins the previous doodle. */
  | { type: 'stroke'; stroke: BrushStroke; color: MarkupColor; strokeWidth: number }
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
    case 'stroke': {
      const items = addBrushStroke(history.items, action.stroke, action.color, action.strokeWidth);
      return items === history.items ? history : commit(history, items);
    }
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

/**
 * Where the next brush stroke goes. Strokes in the same colour join the last
 * doodle (up to 50), so free drawing rarely reaches the 20-annotation limit;
 * a new colour, or a note in between, starts a new doodle and keeps the
 * drawing order.
 */
export function strokeTarget(
  items: readonly Annotation[],
  color: MarkupColor,
  strokeWidth: number,
): 'extend' | 'new' | 'full' {
  const last = items.at(-1);
  if (
    last?.kind === 'brush' && !hasMarker(last) && last.color === color &&
    last.strokeWidth === strokeWidth && last.strokes.length < limits.strokesPerBrush
  ) {
    return 'extend';
  }
  return items.length < limits.items ? 'new' : 'full';
}

/** The items with one more stroke; the same array when there is no room for it. */
export function addBrushStroke(
  items: readonly Annotation[],
  stroke: BrushStroke,
  color: MarkupColor,
  strokeWidth: number,
): Annotation[] {
  switch (strokeTarget(items, color, strokeWidth)) {
    case 'extend': {
      const last = items.at(-1) as Extract<Annotation, { kind: 'brush' }>;
      return [...items.slice(0, -1), { ...last, strokes: [...last.strokes, stroke] }];
    }
    case 'new':
      return [...items, { kind: 'brush', strokeWidth, color, strokes: [stroke] }];
    case 'full':
      return items as Annotation[];
  }
}
