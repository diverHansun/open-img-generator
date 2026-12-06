import sharp from 'sharp';
import type { ImageInputLimits, InputImage, InputImageFormat } from '../providers/types';
import { dataUrlPrefix } from '../providers/protocols/input-images';

sharp.cache(false);

export function base64ByteLength(bytes: number): number {
  return 4 * Math.ceil(bytes / 3);
}

function encodedSize(bytes: number, format: InputImageFormat, limits: ImageInputLimits): number {
  const prefix = limits.encoding === 'data-url' ? dataUrlPrefix(`image/${format}`).length : 0;
  return prefix + base64ByteLength(bytes);
}

// libvips can decode all pixels in a PNG that lost its IEND chunk.
function hasPngEnd(bytes: Buffer): boolean {
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(pos);
    if (pos + length + 12 > bytes.length) return false;
    if (bytes.readUInt32BE(pos + 4) === 0x49454e44) return length === 0;
    pos += length + 12;
  }
  return false;
}

function fitsDimensions(width: number, height: number, limits: ImageInputLimits): boolean {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  return short >= (limits.minEdge ?? 1) && long <= (limits.maxEdge ?? Infinity) &&
    width * height <= (limits.maxPixels ?? Infinity) && long / short <= (limits.maxAspectRatio ?? Infinity);
}

export async function fitInputImage(
  bytes: Buffer,
  limits: ImageInputLimits,
  inputCount: number,
  deadline = Infinity,
): Promise<InputImage> {
  const image = () => {
    // Keep sharp's default limitInputPixels. The JS deadline also covers time in the libuv queue.
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new DOMException('Image preparation timed out', 'TimeoutError');
    const pipeline = sharp(bytes, { failOn: 'warning' });
    return Number.isFinite(remaining)
      ? pipeline.timeout({ seconds: Math.min(3600, Math.ceil(remaining / 1000)) })
      : pipeline;
  };
  try {
    const meta = await image().metadata();
    const { width, height } = meta.autoOrient;
    const format = meta.format;
    if (format !== 'png' && format !== 'jpeg' && format !== 'webp' && format !== 'gif') {
      throw new Error();
    }
    if (format === 'png' && !hasPngEnd(bytes)) throw new Error();
    if (format === 'webp' && bytes.readUInt32LE(4) + 8 > bytes.length) throw new Error();
    const long = Math.max(width, height);
    const short = Math.min(width, height);
    const minEdge = limits.minEdge ?? 1;
    if (short < minEdge || long / short > (limits.maxAspectRatio ?? Infinity)) throw new Error();

    const budget = Math.min(limits.maxBytes, Math.floor((limits.maxTotalBytes ?? Infinity) / inputCount));
    const outputFormat = limits.formats.find(f => f === format) ??
      (limits.formats.includes('png') ? 'png' : limits.formats[0]);
    const contentType = `image/${outputFormat}` as const;
    const currentSize = encodedSize(bytes.length, outputFormat, limits);
    const sizeCap = Math.min(1, (limits.maxEdge ?? Infinity) / long,
      Math.sqrt((limits.maxPixels ?? Infinity) / (width * height)));
    if (format === outputFormat && !meta.exif && (meta.orientation ?? 1) <= 1 &&
        (meta.pages ?? 1) === 1 && sizeCap === 1 && currentSize <= budget) {
      // Decode the entire frame into a one-pixel sink. This uses sharp's timed
      // output pipeline without allocating a second full-resolution buffer.
      await image().resize(1, 1, { fit: 'fill', fastShrinkOnLoad: false }).raw().toBuffer();
      return { bytes, contentType, width, height };
    }

    // Apply the 64px long-edge floor within the model's size caps; never upscale.
    const maxLong = Math.floor(Math.min(long * sizeCap, limits.maxPixels ?? Infinity));
    const floor = Math.min(maxLong, Math.max(64, limits.minEdge ? Math.ceil(long * minEdge / short) : 1));
    const firstScale = Math.min(sizeCap, Math.sqrt(budget / currentSize) * 0.9);
    let targetLong = Math.max(floor, Math.floor(long * firstScale));
    for (let attempt = 0; attempt < 3; attempt++) {
      const size = {
        width: Math.max(1, Math.floor(width * targetLong / long)),
        height: Math.max(1, Math.floor(height * targetLong / long)),
        fit: 'inside' as const,
      };
      const { data, info } = await image().rotate().resize(size).toFormat(outputFormat)
        .toBuffer({ resolveWithObject: true });
      if (encodedSize(data.length, outputFormat, limits) <= budget &&
          fitsDimensions(info.width, info.height, limits)) {
        return { bytes: data, contentType, width: info.width, height: info.height };
      }
      const nextLong = Math.max(floor, Math.floor(targetLong * 0.75));
      if (nextLong === targetLong) break;
      targetLong = nextLong;
    }
  } catch {
    // Neither a native decoder's message nor its input belongs in job errors.
    if (performance.now() >= deadline) throw new DOMException('Image preparation timed out', 'TimeoutError');
  }
  throw new Error('INPUT_IMAGE_INVALID');
}
