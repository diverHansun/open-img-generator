// Coordinates are fractions of the upright main image. Stroke width is relative to its width.
export const ANNOTATION_FORMAT_VERSION = 1;
export const ANNOTATION_LIMITS = {
  items: 20,
  commentLength: 500,       // UTF-16 code units after trimming and folding line breaks
  totalCommentLength: 4_000,
  strokesPerBrush: 50,
  totalPoints: 10_000,      // pairs of coordinates
  strokeWidth: 0.1,
  coordinateScale: 10_000,  // four decimal places
  jsonBytes: 256 * 1024,
} as const;

export type PointAnnotation = { kind: 'point'; x: number; y: number; comment: string };
export type BoxAnnotation = {
  kind: 'box'; x: number; y: number; width: number; height: number; comment: string;
};
/**
 * Preset brush colours, by the name stored in annotation data. The canvas and server
 * share this palette. Custom colours are stored directly as six-digit hex.
 */
export const MARKUP_COLORS = {
  red: '#E5484D',
  orange: '#F59E0B',
  blue: '#2563EB',
  green: '#16A34A',
  black: '#18181B',
  white: '#FFFFFF',
} as const;
export type PresetColor = keyof typeof MARKUP_COLORS;
export type HexColor = `#${string}`;
export type MarkupColor = PresetColor | HexColor;
export const DEFAULT_MARKUP_COLOR: MarkupColor = 'red';

export function isHexColor(value: unknown): value is HexColor {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
}

export function isMarkupColor(value: unknown): value is MarkupColor {
  return isHexColor(value) || (typeof value === 'string' && Object.hasOwn(MARKUP_COLORS, value));
}

export type BrushStroke = { points: number[] }; // [x0, y0, x1, y1, ...]
/** Without `color` (data saved before colours existed) a brush keeps the original markup red. */
export type BrushAnnotation = {
  kind: 'brush'; strokeWidth: number; strokes: BrushStroke[]; color?: MarkupColor; comment?: string;
};
export type Annotation = PointAnnotation | BoxAnnotation | BrushAnnotation;
export type AnnotationSet = { version: typeof ANNOTATION_FORMAT_VERSION; items: Annotation[] };

export function normalizeAnnotationComment(text: string): string {
  return text.trim().replace(/\r\n|[\n\r\u0085\u2028\u2029]/g, ' ');
}

/**
 * Points, boxes and commented brushes carry a numbered badge; a plain brush
 * doodle does not. Numbers count badged items only, in order, so the badges on
 * the image and the lines of the prompt note always agree.
 */
export function hasMarker(item: Annotation): boolean {
  return item.kind !== 'brush' || normalizeAnnotationComment(item.comment ?? '') !== '';
}

export function markerNumbers(items: readonly Annotation[]): (number | null)[] {
  let next = 0;
  return items.map((item) => (hasMarker(item) ? ++next : null));
}
