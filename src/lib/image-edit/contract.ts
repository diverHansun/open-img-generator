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
export type BrushStroke = { points: number[] }; // [x0, y0, x1, y1, ...]
export type BrushAnnotation = {
  kind: 'brush'; strokeWidth: number; strokes: BrushStroke[]; comment?: string;
};
export type Annotation = PointAnnotation | BoxAnnotation | BrushAnnotation;
export type AnnotationSet = { version: typeof ANNOTATION_FORMAT_VERSION; items: Annotation[] };

export function normalizeAnnotationComment(text: string): string {
  return text.trim().replace(/\r\n|[\n\r\u0085\u2028\u2029]/g, ' ');
}
