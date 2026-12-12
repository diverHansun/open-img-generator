import sharp from 'sharp';
import { expect, it } from 'vitest';
import { makeAnnotationSet } from '../../../../tests/factories';
import type { Annotation, AnnotationSet } from '../contract';
import { DIGIT_PATHS } from '../style';
import { validateAnnotations } from '../validate';
import { renderMarkup } from './render';
import { buildMarkupSvg } from './svg';

const set = (...items: Annotation[]): AnnotationSet => ({ version: 1, items });
const point = (x: number, y: number): Annotation => ({ kind: 'point', x, y, comment: '杯🥤' });
const noteBlue = [37, 99, 235, 255];
const clear = [0, 0, 0, 0];
async function raster(annotations: AnnotationSet, width: number, height: number) {
  const { bytes } = await renderMarkup(annotations, { width, height });
  expect(await sharp(bytes).metadata()).toMatchObject({ format: 'png', width, height, channels: 4, hasAlpha: true });
  const pixels = await sharp(bytes).raw().toBuffer();
  return { pixels, at(x: number, y: number) {
    const offset = (y * width + x) * 4;
    return [...pixels.subarray(offset, offset + 4)];
  } };
}

it('REN-1 renders the point on the transparent RGBA main-image grid', async () => {
  const image = await raster(set(point(0.25, 0.5)), 1024, 768);
  expect(image.at(256, 384)).toEqual(noteBlue);
  for (const [x, y] of [[0, 0], [1023, 0], [0, 767], [1023, 767]]) expect(image.at(x, y)).toEqual(clear);
});

it('REN-2 paints all four box edges, a translucent round brush stroke and a single-point stroke', async () => {
  const image = await raster(set(
    { kind: 'box', x: 0.25, y: 0.25, width: 0.5, height: 0.5, comment: '框' },
    { kind: 'brush', strokeWidth: 0.04, strokes: [{ points: [0.1, 0.1, 0.5, 0.1] }, { points: [0.9, 0.9] }] },
  ), 400, 400);
  for (const [x, y] of [[100, 200], [300, 200], [200, 100], [200, 300]]) expect(image.at(x, y)).toEqual(noteBlue);
  const fill = image.at(200, 200);
  expect(fill[3]).toBe(20);
  // Low-alpha PNG colours are rounded when unpremultiplied.
  noteBlue.slice(0, 3).forEach((v, i) => expect(Math.abs(fill[i] - v)).toBeLessThanOrEqual(13));
  for (const [x, y] of [[80, 40], [205, 40], [360, 360]]) {
    const sample = image.at(x, y);
    [229, 57, 53].forEach((v, i) => expect(Math.abs(sample[i] - v)).toBeLessThanOrEqual(2));
    expect(sample[3]).toBe(115);
  }
  expect(image.at(210, 40)).toEqual(clear);
});

it('REN-3 draws each of 1–20 with visible white digit paths and keeps the badges inside the viewport', async () => {
  const items = Array.from({ length: 20 }, (_, i) => point((i % 5) / 4, Math.floor(i / 5) / 3));
  const size = { width: 768, height: 512 };
  const svg = buildMarkupSvg(set(...items), size);
  expect(svg).not.toMatch(/<text\b|font-family/i);
  const badges = [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)" [^>]*\/><g [^>]*>(.*?)<\/g>/g)];
  expect(badges).toHaveLength(20);
  const image = await raster(set(...items), size.width, size.height);
  for (const [i, [, xs, ys, rs, digits]] of badges.entries()) {
    const [x, y, r] = [xs, ys, rs].map(Number);
    const label = String(i + 1);
    expect([...digits.matchAll(/<path [^>]*d="([^"]+)"/g)].map(match => match[1]))
      .toEqual(Array.from(label, digit => DIGIT_PATHS[Number(digit)]));
    expect(x - r).toBeGreaterThanOrEqual(0);
    expect(y - r).toBeGreaterThanOrEqual(0);
    expect(x + r).toBeLessThan(size.width);
    expect(y + r).toBeLessThan(size.height);
    expect(image.at(Math.floor(x), Math.floor(y + r * 0.73))).toEqual(noteBlue);
    for (let j = 0; j < label.length; j++) {
      // Within the disk, count bright glyph pixels in each digit's own column.
      const half = label.length === 2;
      const start = x + (half && j === 1 ? 0 : -0.75 * r);
      const end = x + (half && j === 0 ? 0 : 0.75 * r);
      let bright = 0;
      for (let col = Math.ceil(start); col < end; col++) {
        for (let row = Math.ceil(y - 0.5 * r); row < y + 0.5 * r; row++) {
          if (image.at(col, row)[1] > 195) bright++;
        }
      }
      expect(bright).toBeGreaterThan(2);
    }
  }
  for (const [x, y] of [[0, 0], [767, 0], [0, 511], [767, 511]]) expect(image.at(x, y)).toEqual(noteBlue);
});

it('REN-7 paints brush colours, outlines white strokes in grey and gives plain doodles no badge', async () => {
  const doodle = (color: 'blue' | 'white', y: number): Annotation =>
    ({ kind: 'brush', strokeWidth: 0.04, color, strokes: [{ points: [0.1, y, 0.9, y] }] });
  const items = set(doodle('blue', 0.2), doodle('white', 0.5), { kind: 'point', x: 0.5, y: 0.8, comment: '点' });
  const svg = buildMarkupSvg(items, { width: 400, height: 400 });
  // The point is the only numbered mark, so it is 1 although it is the third item.
  const badges = [...svg.matchAll(/<g transform="translate[^"]*scale[^>]*>(.*?)<\/g>/g)];
  expect(badges.map(match => match[1])).toEqual([`<path transform="translate(0 0)" d="${DIGIT_PATHS[1]}"/>`]);
  expect(svg).toContain('stroke="#2563EB"');
  expect(svg).toMatch(/stroke="#52525B"[^>]*\/><path [^>]*stroke="#FFFFFF"/);
  const image = await raster(items, 400, 400);
  for (const [[x, y], color] of [[[200, 80], [37, 99, 235]], [[200, 200], [255, 255, 255]]] as const) {
    const sample = image.at(x, y);
    color.forEach((v, i) => expect(Math.abs(sample[i] - v)).toBeLessThanOrEqual(2));
    expect(sample[3]).toBe(204);
  }
  // No badge disc next to where either doodle starts.
  expect(image.at(70, 40)).toEqual(clear);
});

it('REN-4 renders identical decoded pixels on each run', async () => {
  const items = makeAnnotationSet();
  const first = await raster(items, 320, 256);
  const second = await raster(items, 320, 256);
  expect(first.pixels.equals(second.pixels)).toBe(true);
});

it.each([[768, 256], [256, 256]])('REN-5 keeps the 16px minimum point diameter on %i×%i', async (w, h) => {
  const img = await raster(set(point(0.5, 0.5)), w, h);
  const cx = w / 2;
  const cy = h / 2;
  expect(img.at(cx - 7, cy)[3]).toBe(255);
  expect(img.at(cx + 7, cy)[3]).toBe(255);
  expect(img.at(cx + 11, cy)).toEqual(clear);
});

it('REN-6 is byte-for-byte insensitive to user comments including SVG markup', () => {
  const annotations = makeAnnotationSet();
  // Whether a brush has a comment decides its badge; what the comment says never matters.
  annotations.items[2].comment = '圈出';
  const size = { width: 400, height: 300 };
  const original = buildMarkupSvg(annotations, size);
  for (const item of annotations.items) item.comment = '</svg><script>用户🥤</script><text>abc</text>';
  expect(buildMarkupSvg(annotations, size)).toBe(original);
  expect(original).not.toMatch(/<script|<text|用户|🥤/);
});

it('renders the maximum 20 annotations, 50 strokes per brush, 10,000 points and 4,000 comment units', async () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    kind: 'brush', comment: '🥤'.repeat(100), strokeWidth: 0.01,
    strokes: Array.from({ length: 50 }, (_, j) => ({
      points: Array.from({ length: 20 }, (_, k) => k % 2 === 0 ? (j + Math.floor(k / 2) / 10) / 50 : i / 20),
    })),
  }));
  const value = validateAnnotations({ version: 1, items })!;
  const image = await raster(value, 256, 256);
  expect(image.at(128, 128)[3]).toBeGreaterThan(0);
  expect(image.at(128, 134)).toEqual(clear);
});
