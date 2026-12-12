import { markerNumbers, type AnnotationSet, type BrushStroke } from '../contract';
import { badgeCenter, brushPaint, coordinatePixel, DIGIT_PATHS, MARKUP_STYLE as style } from '../style';

export type ImageDimensions = { width: number; height: number };

function circle(x: number, y: number, radius: number, paint: string) {
  return `<circle cx="${x}" cy="${y}" r="${radius}" ${paint}/>`;
}

type Paint = { stroke: string; outline: string };
const MARK_PAINT: Paint = { stroke: style.color, outline: style.outline };

function outlined(shape: string, weight: number, outline: number, paint: Paint = MARK_PAINT) {
  return `${shape} stroke="${paint.outline}" stroke-width="${weight + 2 * outline}"/>` +
    `${shape} stroke="${paint.stroke}" stroke-width="${weight}"/>`;
}

function pointMarker(x: number, y: number, radius: number, outline: number) {
  const ring = radius * style.pointRingRatio * 2;
  const outer = `<circle cx="${x}" cy="${y}" r="${radius - ring / 2}" fill="none"`;
  const core = `fill="${style.color}" stroke="${style.outline}" stroke-width="${outline}"`;
  return outlined(outer, ring, outline) + circle(x, y, radius * style.pointCoreRatio, core);
}

function brushPath({ points }: BrushStroke, { width, height }: ImageDimensions) {
  let path = `M${coordinatePixel(points[0], width)} ${coordinatePixel(points[1], height)}`;
  // A zero-length segment with a round cap paints a one-point stroke.
  if (points.length === 2) return path + 'h0';
  for (let i = 2; i < points.length; i += 2) {
    path += `L${coordinatePixel(points[i], width)} ${coordinatePixel(points[i + 1], height)}`;
  }
  return path;
}

function badge(number: number, cx: number, cy: number, radius: number, outline: number) {
  const digits = String(number);
  const scale = radius * style.glyphHeightPerRadius;
  const advance = style.glyphWidth + style.glyphGap;
  const left = cx - (digits.length * advance - style.glyphGap) * scale / 2;
  const paths = Array.from(digits, (digit, i) =>
    `<path transform="translate(${i * advance} 0)" d="${DIGIT_PATHS[Number(digit)]}"/>`).join('');
  const paint = `fill="${style.color}" stroke="${style.outline}" stroke-width="${outline}"`;
  return circle(cx, cy, radius, paint) +
    `<g transform="translate(${left} ${cy - scale / 2}) scale(${scale})" fill="none" stroke="${style.outline}" ` +
    `stroke-linecap="round" stroke-linejoin="round" stroke-width="${style.glyphStroke}">${paths}</g>`;
}

export function buildMarkupSvg({ items }: AnnotationSet, size: ImageDimensions): string {
  const { width, height } = size;
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0)) throw new RangeError('Invalid image dimensions');
  const short = Math.min(width, height);
  const pointRadius = Math.max(style.pointMinDiameter, short * style.pointDiameterRatio) / 2;
  const line = Math.max(style.boxMinWidth, short * style.boxWidthRatio);
  const outline = line * style.outlineWidthRatio;
  const radius = Math.min(short / 2, Math.max(style.badgeMinRadius, short * style.badgeRadiusRatio));
  const offset = pointRadius + radius + outline + style.badgeGap;
  const shapes: string[] = [];
  const badges: string[] = [];
  const numbers = markerNumbers(items);

  for (const [index, item] of items.entries()) {
    const x = coordinatePixel(item.kind === 'brush' ? item.strokes[0].points[0] : item.x, width);
    const y = coordinatePixel(item.kind === 'brush' ? item.strokes[0].points[1] : item.y, height);
    switch (item.kind) {
      case 'point':
        shapes.push(pointMarker(x, y, pointRadius, outline));
        break;
      case 'box': {
        const w = coordinatePixel(item.x + item.width, width) - x;
        const h = coordinatePixel(item.y + item.height, height) - y;
        const rect = `<rect x="${x}" y="${y}" width="${w}" height="${h}"`;
        shapes.push(
          `${rect} fill="${style.color}" fill-opacity="${style.boxFillOpacity}"/>`,
          outlined(`${rect} fill="none"`, line, outline),
        );
        break;
      }
      case 'brush': {
        const path = item.strokes.map(stroke => brushPath(stroke, size)).join('');
        const paint = brushPaint(item.color);
        shapes.push(`<g opacity="${paint.opacity}" fill="none" stroke-linecap="round" stroke-linejoin="round">`,
          outlined(`<path d="${path}"`, item.strokeWidth * width, outline, paint), '</g>');
        break;
      }
    }
    // A plain brush doodle is only its strokes; everything else gets its number.
    const number = numbers[index];
    if (number === null) continue;
    const cx = badgeCenter(x, width, radius + outline / 2, offset);
    const cy = badgeCenter(y, height, radius + outline / 2, -offset);
    badges.push(badge(number, cx, cy, radius, outline));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes.join('')}${badges.join('')}</svg>`;
}
