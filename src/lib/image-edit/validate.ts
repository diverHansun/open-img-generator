import { FieldValidationError } from '../errors';
import {
  ANNOTATION_FORMAT_VERSION, ANNOTATION_LIMITS as limits, isHexColor, isMarkupColor, normalizeAnnotationComment,
  type Annotation, type AnnotationSet, type HexColor, type MarkupColor,
} from './contract';

function invalid(field: string, reason: string, annotationNumber?: number): never {
  throw new FieldValidationError('Invalid annotation data', {
    field, reason, ...(annotationNumber === undefined ? {} : { annotationNumber }),
  });
}

export function assertAnnotationFormatVersion(value: unknown, field: 'version' | 'format_version' = 'format_version'):
  asserts value is typeof ANNOTATION_FORMAT_VERSION {
  if (value !== ANNOTATION_FORMAT_VERSION) invalid(field, 'unsupported_version');
}

function record(value: unknown, field: string, number?: number): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    invalid(field, 'object_required', number);
  }
  return value as Record<string, unknown>;
}

function onlyKeys(obj: Record<string, unknown>, keys: readonly string[], field: string, number?: number) {
  for (const key of Object.keys(obj)) {
    if (!keys.includes(key)) invalid(field + '.' + key, 'unknown_field', number);
  }
}

function commentOf(raw: unknown, required: boolean, number: number) {
  if (raw === undefined && !required) return '';
  if (typeof raw !== 'string') invalid('comment', 'string_required', number);
  // CRLF is the only replacement that can shorten the trimmed string (by up to half).
  const trimmed = raw.trim();
  if (trimmed.length > limits.commentLength * 2) invalid('comment', 'too_long', number);
  const comment = normalizeAnnotationComment(trimmed);
  if (comment.length > limits.commentLength) invalid('comment', 'too_long', number);
  if (required && !comment) invalid('comment', 'required', number);
  return comment;
}

function rawFraction(raw: unknown, field: string, number: number, max = 1): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > max) {
    invalid(field, 'out_of_range', number);
  }
  return raw;
}

function gridUnits(n: number) {
  // Compare in the original domain: 0.00015 * 10000 is slightly less than 1.5 in JS.
  const lower = Math.floor(n * limits.coordinateScale);
  return lower + Number(n >= (lower + 0.5) / limits.coordinateScale);
}

function rounded(n: number) {
  return gridUnits(n) / limits.coordinateScale;
}

function extent(raw: unknown, start: number, field: string, number: number) {
  const rawSize = rawFraction(raw, field, number);
  const size = rounded(rawSize);
  // Compare integer grid positions after rounding so an exact image edge stays legal.
  if (start + rawSize > 1 || size <= 0 ||
      gridUnits(start) + gridUnits(rawSize) > limits.coordinateScale) {
    invalid(field, 'out_of_range', number);
  }
  return size;
}

type RawItem =
  | { kind: 'point'; x: unknown; y: unknown; comment: string }
  | { kind: 'box'; x: unknown; y: unknown; width: unknown; height: unknown; comment: string }
  | { kind: 'brush'; strokeWidth: unknown; strokes: { points: unknown[] }[]; color?: MarkupColor; comment?: string };

// Inspect only bounded metadata. No allocation or traversal of coordinate arrays
// until the totals across *all* items are known to fit.
function checkBudgets(items: unknown[]): asserts items is RawItem[] {
  let pointCount = 0;
  let commentLength = 0;
  for (const [i, raw] of items.entries()) {
    const number = i + 1;
    const item = record(raw, 'items', number);
    const { kind } = item;
    if (kind !== 'brush' && kind !== 'point' && kind !== 'box') invalid('kind', 'unknown_kind', number);
    commentLength += commentOf(item.comment, kind !== 'brush', number).length;
    if (commentLength > limits.totalCommentLength) invalid('comment', 'total_too_long');

    if (kind !== 'brush') {
      onlyKeys(item, kind === 'point' ? ['kind', 'comment', 'x', 'y'] :
        ['kind', 'comment', 'x', 'y', 'width', 'height'], 'items', number);
      continue;
    }
    onlyKeys(item, ['kind', 'comment', 'strokeWidth', 'strokes', 'color'], 'items', number);
    // An omitted colour is the original markup red; accept only preset names or six-digit hex.
    if (item.color !== undefined && !isMarkupColor(item.color)) invalid('color', 'unknown_color', number);
    if (!Array.isArray(item.strokes) || !item.strokes.length || item.strokes.length > limits.strokesPerBrush) {
      invalid('strokes', 'invalid_length', number);
    }
    for (const [j, rawStroke] of item.strokes.entries()) {
      const field = `strokes[${j}]`;
      const stroke = record(rawStroke, field, number);
      onlyKeys(stroke, ['points'], field, number);
      if (!Array.isArray(stroke.points) || stroke.points.length < 2 || stroke.points.length % 2 !== 0) {
        invalid(field + '.points', 'invalid_length', number);
      }
      pointCount += stroke.points.length / 2;
      if (pointCount > limits.totalPoints) invalid('points', 'too_many_points');
    }
  }
}

function normalizeItem(item: RawItem, number: number): Annotation {
  const comment = normalizeAnnotationComment(item.comment ?? '');
  if (item.kind === 'brush') {
    const color = isHexColor(item.color) ? item.color.toUpperCase() as HexColor : item.color;
    const strokeWidth = rounded(rawFraction(item.strokeWidth, 'strokeWidth', number, limits.strokeWidth));
    if (strokeWidth <= 0 || strokeWidth > limits.strokeWidth) invalid('strokeWidth', 'out_of_range', number);
    const strokes = item.strokes.map(({ points }, j) => ({
      points: Array.from(points, (v, k) => rounded(rawFraction(v, `strokes[${j}].points[${k}]`, number))),
    }));
    return {
      kind: 'brush', strokeWidth, strokes,
      ...(color ? { color } : {}),
      ...(comment ? { comment } : {}),
    };
  }
  const rawX = rawFraction(item.x, 'x', number);
  const rawY = rawFraction(item.y, 'y', number);
  const x = rounded(rawX);
  const y = rounded(rawY);
  if (item.kind === 'point') return { kind: 'point', x, y, comment };
  return {
    kind: 'box', x, y, width: extent(item.width, rawX, 'width', number),
    height: extent(item.height, rawY, 'height', number), comment,
  };
}

export function validateAnnotations(value: unknown): AnnotationSet | undefined {
  if (value === undefined) return undefined;
  const data = record(value, 'annotations');
  assertAnnotationFormatVersion(data.version, 'version');
  if (!Array.isArray(data.items) || data.items.length > limits.items) invalid('items', 'invalid_length');
  onlyKeys(data, ['version', 'items'], 'annotations');
  if (data.items.length === 0) return undefined;

  checkBudgets(data.items);
  const items = data.items.map((item, i) => normalizeItem(item, i + 1));
  const annotations = { version: ANNOTATION_FORMAT_VERSION, items } satisfies AnnotationSet;
  assertAnnotationJsonSize(JSON.stringify(annotations));
  return annotations;
}

export function assertAnnotationJsonSize(json: string) {
  if (Buffer.byteLength(json, 'utf8') > limits.jsonBytes) invalid('annotations', 'too_large');
}
