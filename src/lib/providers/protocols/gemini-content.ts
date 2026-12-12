import { toBase64 } from './input-images';
import type { InputImage, ProviderImageRef } from '../types';

/**
 * Shared Gemini `generateContent` image protocol, used by Google AI Studio
 * directly and by ZenMux's Vertex-compatible route. Keeping the request body
 * in one function leaves a single place to change when moving to the
 * Interactions API.
 */

export type GeminiImageRequest = {
  prompt: string;
  inputImages?: readonly InputImage[];
  aspectRatio: string;
  imageSize: string;
};

export function buildGeminiImageRequestBody(
  req: GeminiImageRequest,
): Record<string, unknown> {
  const imageParts = (req.inputImages ?? []).map(image => ({
    inlineData: { mimeType: image.contentType, data: toBase64(image) },
  }));
  return {
    contents: [{ role: 'user', parts: [...imageParts, { text: req.prompt }] }],
    generationConfig: {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: {
        aspectRatio: req.aspectRatio,
        imageSize: req.imageSize,
      },
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function candidatesOf(payload: unknown): Record<string, unknown>[] {
  const candidates = asRecord(payload)?.candidates;
  if (!Array.isArray(candidates)) return [];
  return candidates
    .map(asRecord)
    .filter((candidate): candidate is Record<string, unknown> => candidate !== undefined);
}

export function parseGeminiImages(payload: unknown): ProviderImageRef[] {
  const images: ProviderImageRef[] = [];
  for (const candidate of candidatesOf(payload)) {
    const parts = asRecord(candidate.content)?.parts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      const record = asRecord(part);
      // Thinking models may emit interim images marked as thoughts; only the
      // final rendered image belongs in the gallery.
      if (!record || record.thought === true) continue;
      const inline = asRecord(record.inlineData ?? record.inline_data);
      if (!inline) continue;
      const data = inline.data;
      if (typeof data !== 'string' || data.length === 0) continue;
      const mimeType = inline.mimeType ?? inline.mime_type;
      const contentType =
        typeof mimeType === 'string' && mimeType.startsWith('image/')
          ? mimeType
          : 'image/png';
      images.push({
        source: 'inline',
        url: `data:${contentType};base64,${data}`,
        width: null,
        height: null,
        contentType,
        index: images.length,
      });
    }
  }
  return images;
}

const SAFETY_FINISH_REASONS = new Set([
  'SAFETY',
  'IMAGE_SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'IMAGE_PROHIBITED_CONTENT',
]);

/**
 * Returns the documented block reason when Gemini refused to produce an
 * image, so callers can classify an empty result as a content-policy stop.
 */
export function readGeminiBlockReason(payload: unknown): string | undefined {
  const feedback = asRecord(asRecord(payload)?.promptFeedback);
  const blockReason = feedback?.blockReason;
  if (typeof blockReason === 'string' && blockReason.length > 0) return blockReason;
  for (const candidate of candidatesOf(payload)) {
    const finishReason = candidate.finishReason;
    if (typeof finishReason === 'string' && SAFETY_FINISH_REASONS.has(finishReason)) {
      return finishReason;
    }
  }
  return undefined;
}
