import type { ProviderImageRef } from '../types';

/**
 * Shared parsing for OpenAI Images-compatible `/images/generations`
 * responses (OpenAI, ZenMux, xAI and OpenRouter's Image API). Request bodies
 * stay provider-specific because each vendor accepts different extensions.
 */

const FORMAT_CONTENT_TYPE: Readonly<Record<string, string>> = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

// Shared storage persists only these raster formats (MIME + magic checks);
// GPT Image 2.6's `gif` and `svg` outputs would be paid for, then rejected.
const PERSISTABLE_OUTPUT_FORMATS = new Set(['png', 'jpeg', 'webp']);

/**
 * Copies allowlisted `providerOptions` into an Images request body, dropping
 * output formats the gallery cannot store.
 */
export function applyImagesProviderOptions(
  body: Record<string, unknown>,
  options: Record<string, unknown> | undefined,
  allowedKeys: readonly string[],
): void {
  for (const [key, value] of Object.entries(options ?? {})) {
    if (!allowedKeys.includes(key)) continue;
    if (key === 'output_format' && !PERSISTABLE_OUTPUT_FORMATS.has(String(value))) continue;
    body[key] = value;
  }
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function itemContentType(
  item: Record<string, unknown>,
  fallback: string,
): string {
  // Vendors name the per-image MIME differently: ZenMux `content_type`, xAI
  // `mime_type`, OpenRouter `media_type`. Only image types are trusted here.
  for (const key of ['content_type', 'mime_type', 'media_type']) {
    const value = stringField(item, key);
    if (value?.startsWith('image/')) return value;
  }
  return fallback;
}

export function parseOpenAiImagesResponse(payload: unknown): ProviderImageRef[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const data = payload as Record<string, unknown>;
  const rawData = data.data;
  if (!Array.isArray(rawData)) return [];

  const outputFormat = stringField(data, 'output_format') ?? 'png';
  const fallbackContentType = FORMAT_CONTENT_TYPE[outputFormat] ?? 'image/png';

  return rawData.map((item, idx) => {
    const img =
      item && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : {};
    const url = stringField(img, 'url') ?? '';
    const base64 = stringField(img, 'b64_json') ?? '';
    const contentType = itemContentType(img, fallbackContentType);
    return {
      source: url ? 'remote' as const : 'inline' as const,
      // Base64 payloads become data URLs so the shared storage layer persists
      // URL and inline responses without provider-specific logic.
      url: url || (base64 ? `data:${contentType};base64,${base64}` : ''),
      width: null,
      height: null,
      contentType,
      index: idx,
      revisedPrompt: stringField(img, 'revised_prompt'),
    };
  });
}

/** Reads the `{ error: { message, code, type } }` envelope used by these APIs. */
export function readOpenAiErrorEnvelope(body: unknown): {
  message?: string;
  code?: unknown;
  type?: unknown;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const error = (body as Record<string, unknown>).error;
  if (typeof error === 'string') return { message: error };
  if (!error || typeof error !== 'object' || Array.isArray(error)) return {};
  const record = error as Record<string, unknown>;
  return {
    message: typeof record.message === 'string' ? record.message : undefined,
    code: record.code,
    type: record.type,
  };
}
