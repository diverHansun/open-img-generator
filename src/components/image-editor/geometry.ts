import { ANNOTATION_LIMITS, hasMarker, type Annotation } from '@/lib/image-edit/contract';
import { MARKUP_STYLE as style, badgeCenter, coordinatePixel } from '@/lib/image-edit/style';

/**
 * Coordinates are fractions of the upright image (0–1, origin top-left), the
 * same space the server validates and rasterizes. Pixel sizes below mirror
 * `markup/svg.ts`, so hit areas match what is drawn.
 */
export type Fraction = { x: number; y: number };
export type ImageSize = { width: number; height: number };
export type Rect = { left: number; top: number; width: number; height: number };

const SCALE = ANNOTATION_LIMITS.coordinateScale;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Four decimal places, as the server stores them. */
export function roundFraction(value: number): number {
  return Math.round(clamp01(value) * SCALE) / SCALE;
}

/** Where a pointer falls on the displayed image, clamped onto it. */
export function toFraction(clientX: number, clientY: number, rect: Rect): Fraction {
  return {
    x: clamp01((clientX - rect.left) / rect.width),
    y: clamp01((clientY - rect.top) / rect.height),
  };
}

export function fractionToScreen(point: Fraction, rect: Rect): { x: number; y: number } {
  return { x: rect.left + point.x * rect.width, y: rect.top + point.y * rect.height };
}

function extentUnits(a: number, b: number): [start: number, size: number] {
  const start = Math.round(clamp01(Math.min(a, b)) * SCALE);
  let size = Math.round(clamp01(Math.max(a, b)) * SCALE) - start;
  // The server re-checks start + size <= 1 in floating point; stay inside it.
  if (start / SCALE + size / SCALE > 1) size -= 1;
  return [start, size];
}

/** A dragged box on the grid the server uses; null when it collapses to nothing. */
export function boxFromDrag(
  from: Fraction,
  to: Fraction,
): { x: number; y: number; width: number; height: number } | null {
  const [x, width] = extentUnits(from.x, to.x);
  const [y, height] = extentUnits(from.y, to.y);
  if (width < 1 || height < 1) return null;
  return { x: x / SCALE, y: y / SCALE, width: width / SCALE, height: height / SCALE };
}

/**
 * Appends a brush point unless it is closer than `minStep` (in image-width
 * fractions) to the previous one. Keeps strokes light without visible loss.
 */
export function appendStrokePoint(
  points: readonly number[],
  point: Fraction,
  minStep: number,
  aspect: number,
): number[] {
  const x = roundFraction(point.x);
  const y = roundFraction(point.y);
  const length = points.length;
  if (length >= 2) {
    const dx = x - points[length - 2]!;
    const dy = (y - points[length - 1]!) / aspect;
    if (Math.hypot(dx, dy) < minStep) return points as number[];
  }
  return [...points, x, y];
}

/**
 * Drops brush points that lie within `tolerance` (image-width fractions) of the
 * line through their neighbours (Ramer–Douglas–Peucker). A freehand stroke
 * keeps its look with a fraction of the points, so more strokes fit the
 * shared 10,000-point budget.
 */
export function simplifyStroke(points: readonly number[], tolerance: number, aspect: number): number[] {
  const count = points.length / 2;
  if (count <= 2) return [...points];
  // Distances in image-width units: y is scaled by height / width.
  const x = (i: number) => points[i * 2]!;
  const y = (i: number) => points[i * 2 + 1]! / aspect;
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack: [number, number][] = [[0, count - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let farthest = -1;
    let distance = tolerance;
    for (let i = first + 1; i < last; i += 1) {
      const d = segmentDistance(x(i), y(i), x(first), y(first), x(last), y(last));
      if (d > distance) {
        distance = d;
        farthest = i;
      }
    }
    if (farthest < 0) continue;
    keep[farthest] = 1;
    stack.push([first, farthest], [farthest, last]);
  }
  return Array.from(keep).flatMap((kept, i) => (kept ? [points[i * 2]!, points[i * 2 + 1]!] : []));
}

export type MarkupMetrics = {
  pointRadius: number;
  line: number;
  outline: number;
  badgeRadius: number;
  badgeOffset: number;
};

/** The same sizes `buildMarkupSvg` draws with, in image pixels. */
export function markupMetrics({ width, height }: ImageSize): MarkupMetrics {
  const short = Math.min(width, height);
  const pointRadius = Math.max(style.pointMinDiameter, short * style.pointDiameterRatio) / 2;
  const line = Math.max(style.boxMinWidth, short * style.boxWidthRatio);
  const outline = line * style.outlineWidthRatio;
  const badgeRadius = Math.min(short / 2, Math.max(style.badgeMinRadius, short * style.badgeRadiusRatio));
  return {
    pointRadius,
    line,
    outline,
    badgeRadius,
    badgeOffset: pointRadius + badgeRadius + outline + style.badgeGap,
  };
}

function anchorPixel(item: Annotation, size: ImageSize) {
  const x = item.kind === 'brush' ? item.strokes[0]!.points[0]! : item.x;
  const y = item.kind === 'brush' ? item.strokes[0]!.points[1]! : item.y;
  return { x: coordinatePixel(x, size.width), y: coordinatePixel(y, size.height) };
}

export function badgePixel(item: Annotation, size: ImageSize, metrics = markupMetrics(size)) {
  const anchor = anchorPixel(item, size);
  const radius = metrics.badgeRadius + metrics.outline / 2;
  return {
    x: badgeCenter(anchor.x, size.width, radius, metrics.badgeOffset),
    y: badgeCenter(anchor.y, size.height, radius, -metrics.badgeOffset),
  };
}

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function hitsItem(item: Annotation, px: number, py: number, size: ImageSize, m: MarkupMetrics, tolerance: number) {
  const badge = badgePixel(item, size, m);
  if (Math.hypot(px - badge.x, py - badge.y) <= m.badgeRadius + tolerance) return true;
  switch (item.kind) {
    case 'point': {
      const anchor = anchorPixel(item, size);
      return Math.hypot(px - anchor.x, py - anchor.y) <= m.pointRadius + tolerance;
    }
    case 'box': {
      // Only the outline selects a box, so new marks can still go inside it.
      const left = coordinatePixel(item.x, size.width);
      const top = coordinatePixel(item.y, size.height);
      const right = coordinatePixel(item.x + item.width, size.width);
      const bottom = coordinatePixel(item.y + item.height, size.height);
      const band = m.line / 2 + tolerance;
      const inOuter = px >= left - band && px <= right + band && py >= top - band && py <= bottom + band;
      const inInner = px > left + band && px < right - band && py > top + band && py < bottom - band;
      return inOuter && !inInner;
    }
    case 'brush': {
      const reach = (item.strokeWidth * size.width) / 2 + tolerance;
      return item.strokes.some(({ points }) => {
        for (let i = 0; i < points.length; i += 2) {
          const ax = coordinatePixel(points[i]!, size.width);
          const ay = coordinatePixel(points[i + 1]!, size.height);
          const bx = i + 2 < points.length ? coordinatePixel(points[i + 2]!, size.width) : ax;
          const by = i + 2 < points.length ? coordinatePixel(points[i + 3]!, size.height) : ay;
          if (segmentDistance(px, py, ax, ay, bx, by) <= reach) return true;
        }
        return false;
      });
    }
  }
}

/**
 * The topmost numbered mark under a point, as an index; `tolerance` is in
 * image pixels. Plain brush doodles are skipped: a comment can go on top of one.
 */
export function hitTest(
  items: readonly Annotation[],
  point: Fraction,
  size: ImageSize,
  tolerance: number,
): number | null {
  const metrics = markupMetrics(size);
  const px = coordinatePixel(point.x, size.width);
  const py = coordinatePixel(point.y, size.height);
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (hasMarker(item) && hitsItem(item, px, py, size, metrics, tolerance)) return index;
  }
  return null;
}

/** Where a comment bubble attaches: below a point, a box or a brush's extent. */
export function annotationAnchor(item: Annotation): Fraction {
  if (item.kind === 'point') return { x: item.x, y: item.y };
  if (item.kind === 'box') return { x: item.x + item.width / 2, y: item.y + item.height };
  let left = 1;
  let right = 0;
  let bottom = 0;
  for (const { points } of item.strokes) {
    for (let i = 0; i < points.length; i += 2) {
      left = Math.min(left, points[i]!);
      right = Math.max(right, points[i]!);
      bottom = Math.max(bottom, points[i + 1]!);
    }
  }
  return { x: (left + right) / 2, y: bottom };
}

/**
 * Places a bubble under its anchor, flipping above when it would leave the
 * visible area and sliding sideways to stay inside it.
 */
export function placeBubble(
  anchor: { x: number; y: number },
  bubble: { width: number; height: number },
  bounds: Rect,
  gap = 12,
): { left: number; top: number; above: boolean } {
  const bottomEdge = bounds.top + bounds.height;
  const below = anchor.y + gap;
  const above = below + bubble.height > bottomEdge && anchor.y - gap - bubble.height >= bounds.top;
  const top = above ? anchor.y - gap - bubble.height : Math.min(below, bottomEdge - bubble.height);
  const maxLeft = bounds.left + bounds.width - bubble.width;
  const left = Math.max(bounds.left, Math.min(maxLeft, anchor.x - bubble.width / 2));
  return { left, top: Math.max(bounds.top, top), above };
}

/**
 * A failed version's popover, fixed to the viewport: beside the column, or
 * under the row on narrow screens, flipped or slid to stay fully visible.
 */
export function popoverPosition(
  cell: Rect,
  popover: { width: number; height: number },
  viewport: { width: number; height: number },
  below: boolean,
  gap = 8,
  margin = 8,
): { left: number; top: number } {
  const maxLeft = viewport.width - popover.width - margin;
  const maxTop = viewport.height - popover.height - margin;
  if (below) {
    const under = cell.top + cell.height + gap;
    const top = under <= maxTop ? under : Math.max(margin, cell.top - gap - popover.height);
    return { left: Math.max(margin, Math.min(maxLeft, cell.left)), top };
  }
  const right = cell.left + cell.width + gap;
  const left = right <= maxLeft ? right : Math.max(margin, cell.left - gap - popover.width);
  return { left, top: Math.max(margin, Math.min(maxTop, cell.top)) };
}
