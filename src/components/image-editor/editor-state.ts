import type { InputImageRef } from '@/components/input-draft/draft-state';
import type { Annotation } from '@/lib/image-edit/contract';
import type { GenerationTarget, GenerationView, JobView } from '@/lib/web-client';

import {
  annotationHistoryReducer,
  createAnnotationHistory,
  sameAnnotations,
  unsavedCount,
  type AnnotationHistory,
  type AnnotationHistoryAction,
} from './annotation-history';

/** The image the editor was opened on; always the first version, "修改前". */
export const BEFORE_KEY = 'before';

/** What one generation sent from the editor, kept to restore it if it fails. */
export type EditorSubmission = {
  generationId: string;
  targets: GenerationTarget[];
  count: number;
  /** The version that was the main image, and the annotations drawn on it. */
  mainKey: string;
  annotations: Annotation[];
  prompt: string;
  view: GenerationView | null;
};

export type VersionCell =
  | { kind: 'image'; key: string; image: InputImageRef; generationId: string | null }
  | { kind: 'pending'; key: string; generationId: string }
  | {
      kind: 'failed';
      key: string;
      generationId: string;
      error: JobView['error'] | null;
      /** False when the failed request carried no annotations: there is nothing to restore. */
      restorable: boolean;
    };

export type EditorState = {
  before: InputImageRef;
  currentKey: string;
  /** Annotations on the current version. */
  canvas: AnnotationHistory;
  /** Annotations left on other versions in this session; dropped on close. */
  stash: Record<string, Annotation[]>;
  submissions: EditorSubmission[];
};

export type EditorAction =
  | { type: 'canvas'; action: AnnotationHistoryAction }
  | { type: 'select'; key: string }
  | { type: 'submitted'; submission: Omit<EditorSubmission, 'view'> }
  | { type: 'snapshot'; view: GenerationView }
  | { type: 'restore'; generationId: string };

export function createEditorState(before: InputImageRef, annotations: readonly Annotation[] = []): EditorState {
  return {
    before,
    currentKey: BEFORE_KEY,
    canvas: createAnnotationHistory(annotations),
    stash: {},
    submissions: [],
  };
}

function submissionCells(submission: EditorSubmission): VersionCell[] {
  const { generationId, view } = submission;
  if (!view) {
    return submission.targets.flatMap((target) =>
      Array.from({ length: submission.count }, (_, index) => ({
        kind: 'pending' as const,
        key: `${generationId}:${target.provider}:${target.model}:${index}`,
        generationId,
      })),
    );
  }
  return view.jobs.flatMap((job): VersionCell[] => {
    const images = view.images.filter((image) => image.jobId === job.id);
    const cells: VersionCell[] = images.flatMap((image) =>
      image.url
        ? [{
            kind: 'image' as const,
            key: image.id,
            generationId,
            image: { id: image.id, url: image.url, width: image.width, height: image.height, source: 'generated' as const },
          }]
        : [],
    );
    const missing = Math.max(0, submission.count - images.length);
    if (job.status === 'pending' || job.status === 'running') {
      for (let index = 0; index < missing; index += 1) {
        cells.push({ kind: 'pending', key: `${job.id}:${index}`, generationId });
      }
    } else if (job.status === 'failed' || (job.status === 'cancelled' && images.length === 0)) {
      cells.push({
        kind: 'failed',
        key: `${job.id}:failed`,
        generationId,
        error: job.error ?? null,
        restorable: submission.annotations.length > 0,
      });
    }
    return cells;
  });
}

/** "修改前" first, then this session's results in submission order. */
export function versionCells(state: EditorState): VersionCell[] {
  return [
    { kind: 'image', key: BEFORE_KEY, image: state.before, generationId: null },
    ...state.submissions.flatMap(submissionCells),
  ];
}

export function versionImage(state: EditorState, key: string): InputImageRef | null {
  const cell = versionCells(state).find((item) => item.key === key);
  return cell?.kind === 'image' ? cell.image : null;
}

/** Annotations a version would show if selected now. */
export function annotationsOn(state: EditorState, key: string): Annotation[] {
  return key === state.currentKey ? state.canvas.items : state.stash[key] ?? [];
}

function switchTo(state: EditorState, key: string): EditorState {
  if (key === state.currentKey) return state;
  const stash = { ...state.stash, [state.currentKey]: state.canvas.items };
  const items = stash[key] ?? [];
  delete stash[key];
  if (stash[state.currentKey]!.length === 0) delete stash[state.currentKey];
  return { ...state, currentKey: key, stash, canvas: createAnnotationHistory(items) };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'canvas':
      return { ...state, canvas: annotationHistoryReducer(state.canvas, action.action) };
    case 'select':
      // Only finished images can become the main image; no confirmation needed.
      return versionImage(state, action.key) ? switchTo(state, action.key) : state;
    case 'submitted':
      // The annotations went out with the request: the canvas starts clean.
      return {
        ...state,
        canvas: createAnnotationHistory(),
        submissions: [...state.submissions, { ...action.submission, view: null }],
      };
    case 'snapshot':
      return {
        ...state,
        submissions: state.submissions.map((submission) =>
          submission.generationId === action.view.id ? { ...submission, view: action.view } : submission,
        ),
      };
    case 'restore': {
      const submission = state.submissions.find((item) => item.generationId === action.generationId);
      if (!submission || !versionImage(state, submission.mainKey)) return state;
      const switched = switchTo(state, submission.mainKey);
      return {
        ...switched,
        canvas: annotationHistoryReducer(switched.canvas, { type: 'replace', items: submission.annotations }),
      };
    }
  }
}

/** What "完成" last saved into the draft (entry B), and on which version. */
export type SavedAnnotations = { key: string; items: readonly Annotation[] };

/**
 * What closing would throw away, across every version of this session. Only
 * the saved set on the version that stays the draft's main image survives;
 * entry A (no draft) keeps nothing. `changed` also catches pure deletions.
 */
export function annotationsLostOnClose(
  state: EditorState,
  saved: SavedAnnotations | null,
): { count: number; changed: boolean } {
  const keys = new Set([state.currentKey, ...Object.keys(state.stash), ...(saved ? [saved.key] : [])]);
  let count = 0;
  let changed = false;
  for (const key of keys) {
    const items = annotationsOn(state, key);
    const kept = saved && key === saved.key && key === state.currentKey ? saved.items : [];
    count += unsavedCount(items, kept);
    if (!sameAnnotations(items, kept) && (items.length > 0 || key === state.currentKey)) changed = true;
  }
  return { count, changed };
}
