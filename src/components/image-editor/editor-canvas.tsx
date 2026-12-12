'use client';

import * as React from 'react';

import { useLocale } from '@/components/i18n/locale-provider';
import type { InputImageRef } from '@/components/input-draft/draft-state';
import type { Annotation } from '@/lib/image-edit/contract';
import type { TranslationKey } from '@/lib/i18n';

import {
  annotationRoom,
  brushStart,
  keepsAnnotation,
  withComment,
  type AnnotationHistoryAction,
} from './annotation-history';
import {
  imageRect,
  panBy,
  viewScale,
  wheelIntent,
  wheelZoomFactor,
  zoomAt,
  type CanvasArea,
  type CanvasInsets,
  type CanvasView,
} from './canvas-view';
import { BUBBLE_SIZE, CommentBubble } from './comment-bubble';
import {
  annotationAnchor,
  appendStrokePoint,
  boxFromDrag,
  fractionToScreen,
  hitTest,
  placeBubble,
  toFraction,
  type Fraction,
  type ImageSize,
} from './geometry';
import { MarkupOverlay } from './markup-overlay';
import styles from './image-editor.module.css';

export type EditorTool = 'comment' | 'brush';

/** Brush width as a share of the image width; the server's limit is 0.1. */
export const BRUSH_STROKE_WIDTH = 0.008;
const DRAG_THRESHOLD_PX = 4;
const HIT_TOLERANCE_PX = 6;
const BRUSH_STEP_PX = 2;

type Pending = { item: Annotation; index: number | null; comment: string };

type Gesture =
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'comment'; start: Fraction; current: Fraction; dragging: boolean; originX: number; originY: number }
  | { kind: 'brush'; points: number[] };

export type CanvasFocus = { index: number; error: string | null; nonce: number };

/** Space pans only when it would not type or press a focused control. */
function ownsSpace(target: EventTarget | null): boolean {
  return target instanceof Element &&
    target.closest('button, a, input, textarea, select, summary, [contenteditable], [role="menuitemcheckbox"]') !== null;
}

/**
 * The editor canvas: the current version, its markup and the two tools.
 * Comment: click for a point, drag for a box. Brush: strokes drawn before the
 * bubble closes form one annotation.
 */
export function EditorCanvas({
  image,
  items,
  tool,
  enabled,
  view,
  insets,
  focus,
  shortcuts,
  commitRef,
  onViewChange,
  onScaleChange,
  onAction,
  onLimit,
}: {
  image: InputImageRef;
  items: readonly Annotation[];
  tool: EditorTool;
  /** False when no selected model can follow annotations. */
  enabled: boolean;
  view: CanvasView;
  insets: CanvasInsets;
  /** Opens the bubble of an annotation the server rejected. */
  focus: CanvasFocus | null;
  /** False while a confirmation is open: Space must not pan behind it. */
  shortcuts: boolean;
  /** Lets the editor save an open bubble before it submits, finishes or closes. */
  commitRef: React.MutableRefObject<(() => void) | null>;
  onViewChange: (view: CanvasView) => void;
  onScaleChange: (scale: number) => void;
  onAction: (action: AnnotationHistoryAction) => void;
  onLimit: (message: TranslationKey) => void;
}) {
  const { t } = useLocale();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const bubbleRef = React.useRef<HTMLDivElement>(null);
  const [area, setArea] = React.useState<CanvasArea>({ width: 0, height: 0 });
  const [size, setSize] = React.useState<ImageSize | null>(null);
  const [pending, setPendingState] = React.useState<Pending | null>(null);
  const pendingRef = React.useRef<Pending | null>(null);
  const [gesture, setGesture] = React.useState<Gesture | null>(null);
  const [spaceDown, setSpaceDown] = React.useState(false);
  const [focusError, setFocusError] = React.useState<string | null>(null);

  const setPending = React.useCallback((next: Pending | null) => {
    pendingRef.current = next;
    setPendingState(next);
  }, []);

  // A new version: its own size, and an open bubble belongs to the old one.
  React.useEffect(() => {
    setSize(null);
    setPending(null);
  }, [image.url, setPending]);

  React.useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setArea({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const rect = size && area.width > 0 ? imageRect(view, size, area, insets) : null;

  React.useEffect(() => {
    if (size && area.width > 0) onScaleChange(viewScale(view, size, area, insets));
  }, [area, insets, onScaleChange, size, view]);

  // Saves the open bubble. Points and boxes without a comment are dropped.
  const commit = React.useCallback(() => {
    const current = pendingRef.current;
    if (!current) return;
    setPending(null);
    setFocusError(null);
    const item = withComment(current.item, current.comment);
    if (current.index === null) {
      if (keepsAnnotation(item)) onAction({ type: 'add', item });
    } else if (!keepsAnnotation(item)) {
      onAction({ type: 'remove', index: current.index });
    } else if (JSON.stringify(item) !== JSON.stringify(items[current.index])) {
      onAction({ type: 'update', index: current.index, item });
    }
  }, [items, onAction, setPending]);

  React.useEffect(() => {
    commitRef.current = commit;
    return () => {
      commitRef.current = null;
    };
  }, [commit, commitRef]);

  const remove = React.useCallback(() => {
    const current = pendingRef.current;
    if (!current) return;
    setPending(null);
    setFocusError(null);
    if (current.index !== null) onAction({ type: 'remove', index: current.index });
  }, [onAction, setPending]);

  // Clicks anywhere outside the canvas and bubble (panel, toolbar) close the bubble first.
  React.useEffect(() => {
    if (!pending) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      commit();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [commit, pending]);

  // Canvas history changed underneath (undo, clear, version switch): the bubble no longer applies.
  React.useEffect(() => {
    const current = pendingRef.current;
    if (current?.index !== null && current?.index !== undefined && !items[current.index]) setPending(null);
  }, [items, setPending]);

  // Each rejection opens its annotation once; later edits must not reopen it.
  const handledFocus = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!focus || handledFocus.current === focus.nonce) return;
    handledFocus.current = focus.nonce;
    const item = items[focus.index];
    if (!item) return;
    setPending({ item, index: focus.index, comment: item.comment ?? '' });
    setFocusError(focus.error);
  }, [focus, items, setPending]);

  React.useEffect(() => {
    if (!shortcuts) {
      setSpaceDown(false);
      return;
    }
    const down = (event: KeyboardEvent) => {
      if (event.key === ' ' && !ownsSpace(event.target)) {
        event.preventDefault();
        setSpaceDown(true);
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === ' ') setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [shortcuts]);

  // Pinch, ⌘/Ctrl + wheel and mouse wheels zoom at the cursor; trackpad scrolling pans.
  React.useEffect(() => {
    const node = rootRef.current;
    if (!node || !size) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const bounds = node.getBoundingClientRect();
      const anchor = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      if (wheelIntent(event) === 'zoom') {
        const scale = viewScale(view, size, area, insets);
        onViewChange(zoomAt(view, scale * wheelZoomFactor(event), anchor, size, area, insets));
        return;
      }
      onViewChange(panBy(view, -event.deltaX, -event.deltaY, size, area, insets));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [area, insets, onViewChange, size, view]);

  const local = (event: React.PointerEvent) => {
    const bounds = rootRef.current!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  const insideImage = (point: { x: number; y: number }) =>
    rect !== null && point.x >= rect.left && point.x <= rect.left + rect.width &&
    point.y >= rect.top && point.y <= rect.top + rect.height;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!size || !rect) return;
    const point = local(event);
    if (spaceDown || event.button === 1) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setGesture({ kind: 'pan', x: point.x, y: point.y });
      return;
    }
    if (event.button !== 0) return;
    const current = pendingRef.current;
    const extendsBrush = tool === 'brush' && current?.item.kind === 'brush' && current.index === null;
    if (current && !extendsBrush) {
      // The first click away only closes the bubble.
      commit();
      return;
    }
    if (!enabled || !insideImage(point)) return;
    const fraction = toFraction(point.x, point.y, rect);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === 'comment') {
      setGesture({ kind: 'comment', start: fraction, current: fraction, dragging: false, originX: point.x, originY: point.y });
      return;
    }
    const tolerance = HIT_TOLERANCE_PX * (size.width / rect.width);
    const start = brushStart({
      extendsBrush,
      strokes: current?.item.kind === 'brush' ? current.item.strokes.length : 0,
      canAdd: annotationRoom(items).canAdd,
      hit: hitTest(items, fraction, size, tolerance),
    });
    if (start === 'limit-strokes') return onLimit('editor.limitStrokes');
    if (start === 'limit-items') return onLimit('editor.limitItems');
    if (start === 'open-hit') {
      const index = hitTest(items, fraction, size, tolerance)!;
      setPending({ item: items[index]!, index, comment: items[index]!.comment ?? '' });
      return;
    }
    setGesture({ kind: 'brush', points: appendStrokePoint([], fraction, 0, 1) });
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!gesture || !size || !rect) return;
    const point = local(event);
    if (gesture.kind === 'pan') {
      onViewChange(panBy(view, point.x - gesture.x, point.y - gesture.y, size, area, insets));
      setGesture({ kind: 'pan', x: point.x, y: point.y });
      return;
    }
    const fraction = toFraction(point.x, point.y, rect);
    if (gesture.kind === 'comment') {
      const dragging = gesture.dragging ||
        Math.hypot(point.x - gesture.originX, point.y - gesture.originY) > DRAG_THRESHOLD_PX;
      setGesture({ ...gesture, current: fraction, dragging });
      return;
    }
    const points = appendStrokePoint(gesture.points, fraction, BRUSH_STEP_PX / rect.width, size.width / size.height);
    if (points !== gesture.points) setGesture({ kind: 'brush', points });
  };

  const finishComment = (done: Extract<Gesture, { kind: 'comment' }>) => {
    if (!size) return;
    if (done.dragging) {
      const box = boxFromDrag(done.start, done.current);
      if (!box) return;
      if (!annotationRoom(items).canAdd) return onLimit('editor.limitItems');
      setPending({ item: { kind: 'box', ...box, comment: '' }, index: null, comment: '' });
      return;
    }
    const hit = hitTest(items, done.start, size, HIT_TOLERANCE_PX * (size.width / rect!.width));
    if (hit !== null) {
      const item = items[hit]!;
      setPending({ item, index: hit, comment: item.comment ?? '' });
      return;
    }
    if (!annotationRoom(items).canAdd) return onLimit('editor.limitItems');
    const [x, y] = appendStrokePoint([], done.start, 0, 1);
    setPending({ item: { kind: 'point', x: x!, y: y!, comment: '' }, index: null, comment: '' });
  };

  const finishStroke = (points: number[]) => {
    if (!size || points.length < 2) return;
    // A tap with the brush on an existing mark opens it instead of painting a dot.
    if (points.length === 2 && !pendingRef.current) {
      const hit = hitTest(items, { x: points[0]!, y: points[1]! }, size, HIT_TOLERANCE_PX * (size.width / rect!.width));
      if (hit !== null) {
        const item = items[hit]!;
        setPending({ item, index: hit, comment: item.comment ?? '' });
        return;
      }
    }
    const current = pendingRef.current;
    const brush = current?.item.kind === 'brush' && current.index === null ? current : null;
    const room = annotationRoom(items).points - (brush?.item.kind === 'brush'
      ? brush.item.strokes.reduce((sum, stroke) => sum + stroke.points.length / 2, 0)
      : 0);
    if (room <= 0) return onLimit('editor.limitPoints');
    const stroke = { points: points.slice(0, room * 2) };
    if (stroke.points.length < points.length) onLimit('editor.limitPoints');
    if (brush && brush.item.kind === 'brush') {
      setPending({ ...brush, item: { ...brush.item, strokes: [...brush.item.strokes, stroke] } });
      return;
    }
    setPending({
      item: { kind: 'brush', strokeWidth: BRUSH_STROKE_WIDTH, strokes: [stroke] },
      index: null,
      comment: '',
    });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const done = gesture;
    setGesture(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (done?.kind === 'comment') finishComment(done);
    if (done?.kind === 'brush') finishStroke(done.points);
  };

  // What the overlay shows: committed marks, the open bubble's mark and the live gesture.
  const shown = React.useMemo(() => {
    const list = [...items];
    if (pending) {
      if (pending.index === null) list.push(pending.item);
      else list[pending.index] = pending.item;
    }
    if (gesture?.kind === 'comment' && gesture.dragging) {
      const box = boxFromDrag(gesture.start, gesture.current);
      if (box) list.push({ kind: 'box', ...box, comment: '' });
    }
    if (gesture?.kind === 'brush') {
      const stroke = { points: gesture.points };
      const last = list.at(-1);
      if (pending?.index === null && last?.kind === 'brush') {
        list[list.length - 1] = { ...last, strokes: [...last.strokes, stroke] };
      } else {
        list.push({ kind: 'brush', strokeWidth: BRUSH_STROKE_WIDTH, strokes: [stroke] });
      }
    }
    return list;
  }, [gesture, items, pending]);

  const bubbleNumber = pending ? (pending.index ?? items.length) + 1 : 0;
  const bubblePosition = pending && rect
    ? placeBubble(
        fractionToScreen(annotationAnchor(pending.item), rect),
        BUBBLE_SIZE,
        {
          left: 8,
          top: insets.top,
          width: Math.max(BUBBLE_SIZE.width, area.width - 16),
          height: Math.max(BUBBLE_SIZE.height, area.height - insets.top - insets.bottom - 8),
        },
      )
    : null;

  return (
    <div
      ref={rootRef}
      className={styles.canvas}
      data-tool={enabled ? tool : undefined}
      data-panning={spaceDown || gesture?.kind === 'pan' || undefined}
      role="application"
      aria-label={t('editor.canvas')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setGesture(null)}
      // While a bubble is open, clicks on the canvas keep typing focus in it;
      // the press itself decides whether to close it or add a brush stroke.
      onMouseDown={(event) => {
        if (pendingRef.current && !bubbleRef.current?.contains(event.target as Node)) event.preventDefault();
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={image.url}
        className={styles.canvasImage}
        src={image.url}
        alt=""
        draggable={false}
        style={rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : { opacity: 0 }}
        onLoad={(event) => {
          const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
          // A zero-sized image (broken SVG, unreadable data) cannot carry marks.
          if (width > 0 && height > 0) setSize({ width, height });
        }}
      />
      {size && rect ? (
        <div
          className={styles.canvasMarkup}
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        >
          <MarkupOverlay items={shown} size={size} />
        </div>
      ) : null}
      {pending && bubblePosition ? (
        <CommentBubble
          number={bubbleNumber}
          focusKey={pending.item.kind === 'brush' ? pending.item.strokes.length : 0}
          value={pending.comment}
          maxLength={annotationRoom(items, pending.index).comment}
          position={bubblePosition}
          error={focusError}
          bubbleRef={bubbleRef}
          onChange={(comment) => setPending({ ...pending, comment })}
          onCommit={commit}
          onDelete={remove}
        />
      ) : null}
    </div>
  );
}
