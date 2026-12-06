import type { InputImage } from '../types';

export function dataUrlPrefix(contentType: InputImage['contentType']): string {
  return `data:${contentType};base64,`;
}

export function toBase64(image: InputImage): string {
  return image.bytes.toString('base64');
}

export function toDataUrl(image: InputImage): string {
  return dataUrlPrefix(image.contentType) + toBase64(image);
}
