import { describe, expect, it } from 'vitest';

import type { Annotation } from '@/lib/image-edit/contract';

import {
  annotationAnchor,
  appendStrokePoint,
  boxFromDrag,
  hitTest,
  placeBubble,
  simplifyStroke,
  popoverPosition,
  roundFraction,
  toFraction,
} from './geometry';

const size = { width: 1000, height: 500 };

describe('editor geometry', () => {
  it('maps pointers onto the displayed image and clamps them to its edges', () => {
    const rect = { left: 100, top: 50, width: 400, height: 200 };
    expect(toFraction(300, 150, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(toFraction(0, 999, rect)).toEqual({ x: 0, y: 1 });
  });

  it('rounds to four decimals like the server', () => {
    expect(roundFraction(0.123456)).toBe(0.1235);
    expect(roundFraction(1.2)).toBe(1);
  });

  it('builds boxes in either drag direction that never leave the image', () => {
    expect(boxFromDrag({ x: 0.6, y: 0.8 }, { x: 0.2, y: 0.4 })).toEqual({ x: 0.2, y: 0.4, width: 0.4, height: 0.4 });
    const edge = boxFromDrag({ x: 0.7, y: 0.3 }, { x: 1.4, y: 1 })!;
    expect(edge.x + edge.width).toBeLessThanOrEqual(1);
    expect(edge.y + edge.height).toBeLessThanOrEqual(1);
    expect(boxFromDrag({ x: 0.5, y: 0.5 }, { x: 0.50001, y: 0.9 })).toBeNull();
  });

  it('thins brush points closer than the minimum step', () => {
    let points = appendStrokePoint([], { x: 0.1, y: 0.1 }, 0.01, 2);
    points = appendStrokePoint(points, { x: 0.101, y: 0.1 }, 0.01, 2);
    expect(points).toEqual([0.1, 0.1]);
    points = appendStrokePoint(points, { x: 0.2, y: 0.1 }, 0.01, 2);
    expect(points).toEqual([0.1, 0.1, 0.2, 0.1]);
  });

  it('simplifies a freehand stroke within the tolerance and keeps its corners', () => {
    // A straight run of 101 points, then a corner and another straight run.
    const line = Array.from({ length: 101 }, (_, i) => [0.1 + i * 0.004, 0.2]).flat();
    const corner = Array.from({ length: 50 }, (_, i) => [0.5, 0.2 + (i + 1) * 0.004]).flat();
    expect(simplifyStroke([...line, ...corner], 0.001, 2)).toEqual([0.1, 0.2, 0.5, 0.2, 0.5, 0.4]);
    // A wobble bigger than the tolerance survives.
    expect(simplifyStroke([0, 0, 0.5, 0.01, 1, 0], 0.001, 1)).toEqual([0, 0, 0.5, 0.01, 1, 0]);
    expect(simplifyStroke([0.3, 0.3], 0.001, 1)).toEqual([0.3, 0.3]);
  });

  it('hits points, box outlines, commented brush strokes and badges, topmost first', () => {
    const items: Annotation[] = [
      { kind: 'box', x: 0.1, y: 0.1, width: 0.5, height: 0.6, comment: 'box' },
      { kind: 'point', x: 0.3, y: 0.3, comment: 'point' },
      { kind: 'brush', strokeWidth: 0.01, strokes: [{ points: [0.7, 0.8, 0.9, 0.8] }], comment: 'old' },
    ];
    expect(hitTest(items, { x: 0.3, y: 0.3 }, size, 2)).toBe(1);
    expect(hitTest(items, { x: 0.1, y: 0.4 }, size, 2)).toBe(0);
    // Inside a box but away from its outline: free canvas for a new mark.
    expect(hitTest(items, { x: 0.45, y: 0.55 }, size, 2)).toBeNull();
    expect(hitTest(items, { x: 0.8, y: 0.8 }, size, 2)).toBe(2);
    expect(hitTest(items, { x: 0.95, y: 0.1 }, size, 2)).toBeNull();
  });

  it('lets a comment land on a plain brush doodle instead of selecting it', () => {
    const doodle: Annotation = { kind: 'brush', strokeWidth: 0.01, color: 'blue', strokes: [{ points: [0.7, 0.8, 0.9, 0.8] }] };
    expect(hitTest([doodle], { x: 0.8, y: 0.8 }, size, 2)).toBeNull();
  });

  it('anchors bubbles under a mark and keeps them inside the visible area', () => {
    expect(annotationAnchor({ kind: 'box', x: 0.2, y: 0.2, width: 0.4, height: 0.2, comment: '' }))
      .toEqual({ x: 0.4, y: expect.closeTo(0.4, 6) });
    const bounds = { left: 0, top: 0, width: 800, height: 500 };
    const bubble = { width: 280, height: 40 };
    expect(placeBubble({ x: 400, y: 100 }, bubble, bounds)).toEqual({ left: 260, top: 112, above: false });
    // Near the bottom it flips above; near the right edge it slides left.
    expect(placeBubble({ x: 790, y: 480 }, bubble, bounds)).toEqual({ left: 520, top: 428, above: true });
  });

  it('keeps a failure popover on screen beside or under its cell', () => {
    const popover = { width: 220, height: 88 };
    const viewport = { width: 900, height: 700 };
    const cell = { left: 28, top: 150, width: 80, height: 80 };
    expect(popoverPosition(cell, popover, viewport, false)).toEqual({ left: 116, top: 150 });
    // Narrow row: the rightmost cell's popover slides back inside the viewport.
    const right = { left: 838, top: 52, width: 80, height: 80 };
    expect(popoverPosition(right, popover, viewport, true)).toEqual({ left: 672, top: 140 });
    // No room under it: it opens above.
    expect(popoverPosition({ left: 20, top: 600, width: 80, height: 80 }, popover, viewport, true).top).toBe(504);
  });
});
