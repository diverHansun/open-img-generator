const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');

async function main() {
  const [modules, arch, svgBuilder] = process.argv.slice(2);
  assert.equal(process.arch, arch);
  const root = fs.realpathSync(modules);
  // Resolve as a caller in the probe's working directory, independent of this script.
  const runtimeRequire = createRequire(path.join(process.cwd(), 'probe.cjs'));
  const resolved = fs.realpathSync(runtimeRequire.resolve('sharp'));
  assert.ok(resolved.startsWith(path.join(root, 'sharp') + path.sep), resolved);
  const { buildMarkupSvg } = require(svgBuilder);
  const loadedBeforeSharp = new Set(Object.keys(require.cache));
  const sharp = runtimeRequire('sharp');
  sharp.cache(false);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8"><rect width="6" height="8" fill="red"/></svg>');
  const jpeg = await sharp(svg).flatten({ background: 'white' }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const metadata = await sharp(jpeg).metadata();
  assert.deepEqual([metadata.format, metadata.width, metadata.height, metadata.orientation], ['jpeg', 12, 8, 6]);
  const upright = await sharp(jpeg).rotate().resize({ width: 4 }).png().toBuffer();
  const { info, data } = await sharp(upright).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [4, 6, 3]);
  assert.ok(data[0] > 200 && data[1] < 40 && data.at(-1) > 200);

  const png = await sharp(svg).resize(6, 4).png().toBuffer();
  assert.equal((await sharp(png).metadata()).format, 'png');
  const rgba = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([rgba.info.width, rgba.info.height, rgba.info.channels], [6, 4, 4]);
  assert.deepEqual([...rgba.data.subarray(0, 4)], [255, 0, 0, 255]);
  assert.equal(rgba.data.at(-1), 0);
  // Check the numbered layer at native size using the actual glyph paths.
  const markup = buildMarkupSvg({ version: 1, items: [{ kind: 'point', x: 0.5, y: 0.5, comment: '杯' }] },
    { width: 256, height: 256 });
  const layer = await sharp(Buffer.from(markup)).ensureAlpha().png().toBuffer();
  const { data: pixels, info: size } = await sharp(layer).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([size.width, size.height, size.channels], [256, 256, 4]);
  const pixel = (x, y) => [...pixels.subarray(4 * (256 * y + x), 4 * (256 * y + x + 1))];
  assert.deepEqual(pixel(0, 0), [0, 0, 0, 0]);
  const noteBlue = [37, 99, 235, 255];
  assert.deepEqual(pixel(128, 128), noteBlue);
  // Look inside the badge, away from its rim: both the blue disk and white numeral must render.
  const interior = [];
  for (let y = 102; y <= 111; y++) {
    for (let x = 145; x <= 153; x++) interior.push(pixel(x, y));
  }
  assert.ok(interior.some(sample => sample.every((channel, index) => channel === noteBlue[index])));
  assert.ok(interior.some(([red, green, blue, alpha]) => red >= 225 && green >= 225 && blue >= 225 && alpha === 255));
  for (const file of Object.keys(require.cache)) {
    if (!loadedBeforeSharp.has(file)) assert.ok(fs.realpathSync(file).startsWith(root + path.sep), file);
  }
  console.info(`sharp ${sharp.versions.sharp} (${arch}) at ${resolved}: JPEG 12x8 → PNG 4x6, SVG → RGBA PNG 6x4, numbered markup → RGBA PNG 256x256`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
