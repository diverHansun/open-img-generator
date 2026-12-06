import sharp from 'sharp';
import { expect, it } from 'vitest';

it('orients an EXIF JPEG before resizing and decodes the PNG pixels and alpha', async () => {
  sharp.cache(false);
  // The left half of the stored JPEG becomes the top half in EXIF orientation 6.
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="16" height="16" fill="red"/></svg>');
  const jpeg = await sharp(svg).flatten({ background: 'blue' })
    .withMetadata({ orientation: 6 }).jpeg({ chromaSubsampling: '4:4:4' }).toBuffer();
  const options = { limitInputPixels: 32 * 16 };
  expect(await sharp(jpeg, options).metadata()).toMatchObject({
    format: 'jpeg', width: 32, height: 16, orientation: 6,
  });
  await expect(sharp(jpeg, { limitInputPixels: 511 }).toBuffer()).rejects.toThrow(/pixel limit/i);

  const png = await sharp(jpeg, options).rotate().resize({ width: 4 })
    .ensureAlpha(0.4).png().toBuffer();
  expect(await sharp(png).metadata()).toMatchObject({ format: 'png', width: 4, height: 8, hasAlpha: true });
  const pixels = await sharp(png).raw().toBuffer();
  // JPEG is lossy. Sample a pixel well inside each coloured region.
  const top = pixels.subarray(0, 4);
  const bottom = pixels.subarray(-4);
  expect(top[0]).toBeGreaterThan(245);
  expect(top[2]).toBeLessThan(10);
  expect(bottom[0]).toBeLessThan(10);
  expect(bottom[2]).toBeGreaterThan(245);
  expect([top[3], bottom[3]]).toEqual([102, 102]);
});
