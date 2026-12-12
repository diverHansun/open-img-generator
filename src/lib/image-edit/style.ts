import { isHexColor, isMarkupColor, MARKUP_COLORS, type MarkupColor } from './contract';

// Shared by the preview canvas and the rasterizer. Dimensions scale with the short edge.
export const MARKUP_STYLE = {
  color: MARKUP_COLORS.blue,
  boxFillOpacity: 0.08,
  legacyBrushColor: '#E53935',
  outline: '#FFFFFF',
  darkOutline: '#52525B', // keeps pale brush strokes visible on light images
  pointDiameterRatio: 0.03,
  pointMinDiameter: 16,
  pointCoreRatio: 0.55,
  pointRingRatio: 0.14,
  boxWidthRatio: 0.004,
  boxMinWidth: 3,
  outlineWidthRatio: 0.35,
  brushOpacity: 0.45, // brushes saved before colours existed
  colorBrushOpacity: 0.8,
  badgeRadiusRatio: 0.017,
  badgeMinRadius: 10,
  badgeGap: 2,
  edgeInset: 1,
  pixelCenter: 0.5,
  glyphWidth: 0.56, // glyph units, height = 1
  glyphGap: 0.24,
  glyphHeightPerRadius: 1.04,
  glyphStroke: 0.14,
} as const;

export const DIGIT_PATHS = [
  'M.12 0H.44L.56 .14V.86L.44 1H.12L0 .86V.14Z',
  'M.06 .22L.29 0V1M.06 1H.51',
  'M0 .16L.12 0H.43L.56 .14V.34L0 .92V1H.56',
  'M0 .06L.12 0H.44L.56 .14V.35L.39 .5H.17M.39 .5L.56 .65V.86L.43 1H.12L0 .92',
  'M.42 1V0L0 .65H.56',
  'M.56 0H0V.48H.41L.56 .63V.85L.42 1H.12L0 .9',
  'M.49 0H.26L0 .33V.85L.13 1H.43L.56 .85V.62L.44 .49H.12L0 .59',
  'M0 0H.56L.18 1',
  'M.12 0H.44L.56 .13V.35L.42 .5H.14L0 .35V.13ZM.14 .5L0 .64V.86L.12 1H.44L.56 .86V.64L.42 .5',
  'M.07 1H.3L.56 .66V.14L.43 0H.13L0 .14V.38L.13 .51H.43L.56 .4',
] as const;

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(offset => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export type BrushPaint = { stroke: string; outline: string; opacity: number };

/**
 * How a brush is painted: its chosen colour, or the original markup red when it
 * has none. Only validated colours reach the SVG, even from unvalidated browser data.
 */
export function brushPaint(color: MarkupColor | undefined): BrushPaint {
  if (!isMarkupColor(color)) return { stroke: MARKUP_STYLE.legacyBrushColor, outline: MARKUP_STYLE.outline, opacity: MARKUP_STYLE.brushOpacity };
  const stroke = isHexColor(color) ? color.toUpperCase() : MARKUP_COLORS[color];
  return {
    stroke,
    outline: relativeLuminance(stroke) > 0.82 ? MARKUP_STYLE.darkOutline : MARKUP_STYLE.outline,
    opacity: MARKUP_STYLE.colorBrushOpacity,
  };
}

// SVG coordinates run from 0 to size. Endpoints land at the first/last pixel center.
export function coordinatePixel(fraction: number, size: number): number {
  return MARKUP_STYLE.pixelCenter + Math.max(0, Math.min(1, fraction)) * (size - 1);
}

export function badgeCenter(anchor: number, size: number, radius: number, offset: number): number {
  const inset = Math.min(size / 2, radius + MARKUP_STYLE.edgeInset);
  // Flip to the other side of the anchor when a badge would extend past the image.
  const candidate = anchor + offset;
  const center = candidate < inset || candidate > size - inset ? anchor - offset : candidate;
  return Math.max(inset, Math.min(size - inset, center));
}
