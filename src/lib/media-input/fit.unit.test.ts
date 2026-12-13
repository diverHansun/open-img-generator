import { crc32 } from 'node:zlib';
import sharp, { type ResizeOptions } from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import { toBase64, toDataUrl } from '../providers/protocols/input-images';
import type { ImageInputLimits } from '../providers/types';
import { base64ByteLength, fitInputImage } from './fit';

const limits: ImageInputLimits = {
  maxBytes: 1_000_000, formats: ['png', 'jpeg', 'webp'], encoding: 'data-url',
};
const fixture = (width = 160, height = 80) =>
  sharp({ create: { width, height, channels: 3, background: 'red' } });
afterEach(() => vi.restoreAllMocks());

it('counts padding and the actual wire prefix, without encoding just to measure', async () => {
  expect([0, 1, 2, 3, 4, 5, 6, 7].map(base64ByteLength)).toEqual([0, 4, 4, 4, 8, 8, 8, 12]);
  const bytes = await fixture().png().toBuffer();
  const rawSize = bytes.toString('base64').length;
  const encoded = 'data:image/png;base64,' + bytes.toString('base64');
  for (const [encoding, maxBytes] of [['data-url', encoded.length], ['base64', rawSize]] as const) {
    const output = await fitInputImage(bytes, { ...limits, encoding, maxBytes }, 1);
    expect(output.bytes).toBe(bytes);
    expect(toDataUrl(output)).toBe(encoded);
    expect(toBase64(output)).toBe(bytes.toString('base64'));
    const smaller = await fitInputImage(bytes, { ...limits, encoding, maxBytes: maxBytes - 1 }, 1);
    expect(smaller.width).toBeLessThan(output.width);
    expect((encoding === 'data-url' ? toDataUrl(smaller) : toBase64(smaller)).length).toBeLessThan(maxBytes);
  }
});

it.each(['png', 'jpeg', 'webp'] as const)('preserves complete untagged %s and rejects truncation', async format => {
  const bytes = await fixture().toFormat(format).toBuffer();
  expect((await fitInputImage(bytes, limits, 1)).bytes).toBe(bytes);
  for (const incomplete of [bytes.subarray(0, -1), bytes.subarray(0, Math.floor(bytes.length / 2))]) {
    await expect(fitInputImage(incomplete, limits, 1)).rejects.toThrow(/^INPUT_IMAGE_INVALID$/);
  }
});

it.each(['jpeg', 'webp', 'png'] as const)('strips private EXIF even without rotation for %s', async format => {
  const bytes = await fixture().withExif({ IFD0: { Artist: 'private-artist' } }).toFormat(format).toBuffer();
  expect((await sharp(bytes).metadata()).exif?.includes('private-artist')).toBe(true);
  const output = await fitInputImage(bytes, limits, 1);
  expect(output).toMatchObject({ width: 160, height: 80, contentType: `image/${format}` });
  expect((await sharp(output.bytes).metadata()).exif).toBeUndefined();
});

it('rotates before applying the edge limit and converting to PNG', async () => {
  const svg = '<svg width="160" height="80"><rect width="80" height="80" fill="red"/></svg>';
  const jpeg = await sharp(Buffer.from(svg)).flatten({ background: 'blue' })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const image = await fitInputImage(jpeg, { ...limits, formats: ['png'], maxEdge: 80 }, 1);
  expect(image).toMatchObject({ width: 40, height: 80, contentType: 'image/png' });
  const meta = await sharp(image.bytes).metadata();
  expect(meta).toMatchObject({ width: 40, height: 80, format: 'png' });
  expect(meta.exif).toBeUndefined();
  const pixels = await sharp(image.bytes).removeAlpha().raw().toBuffer();
  expect(pixels[0]).toBeGreaterThan(240);
  expect(pixels.at(-1)).toBeGreaterThan(240);
});

it('encodes only the first frame of an animated WebP', async () => {
  const frames = Buffer.concat([Buffer.alloc(3 * 64 * 64, 20), Buffer.alloc(3 * 64 * 64, 220)]);
  const bytes = await sharp(frames, { raw: { channels: 3, width: 64, height: 128, pageHeight: 64 } })
    .webp({ lossless: true }).toBuffer();
  expect((await sharp(bytes).metadata()).pages).toBe(2);
  const image = await fitInputImage(bytes, limits, 1);
  expect(image).toMatchObject({ width: 64, height: 64 });
  expect((await sharp(image.bytes).metadata()).pages ?? 1).toBe(1);
  const pixels = await sharp(image.bytes).raw().toBuffer();
  expect(pixels[0]).toBeCloseTo(20, -1);
});

it('stops after three real resizes when the resulting encoding cannot fit', async () => {
  const bytes = await fixture(1024, 1024).png({ palette: true, colours: 2 }).toBuffer();
  const resize = vi.spyOn(sharp.prototype, 'resize');
  await expect(fitInputImage(bytes, { ...limits, maxBytes: 200 }, 1)).rejects.toThrow(/^INPUT_IMAGE_INVALID$/);
  const widths = resize.mock.calls.map(([size]) => (size as ResizeOptions).width!);
  expect(widths).toHaveLength(3);
  expect(widths[1]).toBeCloseTo(widths[0] * 0.75, -1);
  expect(widths[2]).toBeCloseTo(widths[1] * 0.75, -1);
});

it('enforces model geometry and shrinks an otherwise valid input to its pixel budget', async () => {
  const constrained = { ...limits, maxPixels: 10_000, minEdge: 15, maxAspectRatio: 16 };
  for (const [w, h] of [[128, 14], [640, 32], [32, 640]]) {
    await expect(fitInputImage(await fixture(w, h).png().toBuffer(), constrained, 1))
      .rejects.toThrow(/^INPUT_IMAGE_INVALID$/);
  }
  const image = await fitInputImage(await fixture(200, 200).png().toBuffer(), constrained, 1);
  expect(image).toMatchObject({ width: 100, height: 100 });
});

it('rejects a pixel bomb before decoding and returns only a safe error for invalid bytes', async () => {
  const png = await fixture().png().toBuffer();
  png.writeUInt32BE(25_000, 16);
  png.writeUInt32BE(25_000, 20);
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  await expect(sharp(png).metadata()).rejects.toThrow(/pixel limit/i);
  for (const bytes of [png, Buffer.from('data:image/png;base64,private')]) {
    await expect(fitInputImage(bytes, limits, 1)).rejects.toThrow(/^INPUT_IMAGE_INVALID$/);
  }
});

it('detects broken pixel data even when all PNG chunks are complete', async () => {
  const png = await fixture().png().toBuffer();
  const idat = png.indexOf('IDAT');
  const length = png.readUInt32BE(idat - 4);
  png.fill(0, idat + 4, idat + 4 + length);
  png.writeUInt32BE(crc32(png.subarray(idat, idat + 4 + length)), idat + 4 + length);
  for (const maxEdge of [80, 200]) {
    await expect(fitInputImage(png, { ...limits, maxEdge }, 1)).rejects.toThrow(/^INPUT_IMAGE_INVALID$/);
  }
});

it('fits a one-pixel strip when the model permits its aspect ratio', async () => {
  const png = await fixture(160, 1).png().toBuffer();
  expect(await fitInputImage(png, { ...limits, maxEdge: 80 }, 1)).toMatchObject({ width: 80, height: 1 });
});

it.each(['jpeg', 'png', 'webp'] as const)('removes GPS in XMP-only %s images', async format => {
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="25,0N" exif:GPSLongitude="121,0E"/></rdf:RDF></x:xmpmeta>';
  const source = await fixture().withXmp(xmp).toFormat(format).toBuffer();
  const metadata = await sharp(source).metadata();
  expect(metadata.exif).toBeUndefined();
  expect(metadata.xmp?.includes('GPSLatitude')).toBe(true);
  const { bytes } = await fitInputImage(source, limits, 1);
  expect(bytes.equals(source)).toBe(false);
  expect(bytes.includes('GPSLatitude')).toBe(false);
  expect((await sharp(bytes).metadata()).xmp).toBeUndefined();
});
