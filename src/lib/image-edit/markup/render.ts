import 'server-only';
import sharp from 'sharp';
import type { InputImage } from '../../providers/types';
import type { AnnotationSet } from '../contract';
import { buildMarkupSvg, type ImageDimensions } from './svg';

sharp.cache(false);

export async function renderMarkup(annotations: AnnotationSet, size: ImageDimensions, deadline?: number): Promise<InputImage> {
  const svg = buildMarkupSvg(annotations, size);
  // Retain sharp's input pixel limit. Intrinsic SVG dimensions are already the output size.
  const pipeline = sharp(Buffer.from(svg)).ensureAlpha().png();
  if (deadline !== undefined) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new DOMException('Image preparation timed out', 'TimeoutError');
    pipeline.timeout({ seconds: Math.ceil(remaining / 1000) });
  }
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  if (info.width !== size.width || info.height !== size.height || info.channels !== 4) {
    throw new Error('Unexpected markup raster dimensions or channels');
  }
  return { bytes: data, contentType: 'image/png', width: info.width, height: info.height };
}
