import { MAX_8K_INLINE_JSON_BYTES } from '../../media-output/size-limits';
import type {
  ImageProvider,
  NormalizedRequest,
  SubmitResult,
} from '../types';
import { createProviderError, postJsonWithInlineImageResponse } from '../http-client';
import { googleModelSpecs, type GoogleImageProfile } from '../capabilities/google';
import { modelCapabilityMap, unsupportedModelSubmitResult } from '../model-spec';
import { resolveCredential } from '../../user-config';
import { resolveSyncImageGenerationTimeoutMs } from '../timeout-policy';
import { classifyProviderDiagnostic } from '../error-diagnostics';
import {
  buildGeminiImageRequestBody,
  parseGeminiImages,
  readGeminiBlockReason,
} from '../protocols/gemini-content';
import { mapSyncProviderError, type SyncErrorEnvelope } from '../protocols/sync-errors';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

function resolveImageSize(req: NormalizedRequest, profile: GoogleImageProfile): string {
  const requested = req.providerOptions?.imageSize;
  return typeof requested === 'string' && profile.imageSizes.includes(requested)
    ? requested
    : profile.defaultImageSize;
}

/**
 * Google errors use `{ error: { code, message, status, details[] } }`. A
 * specific `details[].reason` such as API_KEY_INVALID is more precise than
 * the canonical status, so it wins when present.
 */
function readGoogleErrorEnvelope(body: unknown): SyncErrorEnvelope {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const error = (body as Record<string, unknown>).error;
  if (!error || typeof error !== 'object' || Array.isArray(error)) return {};
  const record = error as Record<string, unknown>;
  const details = Array.isArray(record.details) ? record.details : [];
  const reason = details
    .map((detail) =>
      detail && typeof detail === 'object'
        ? (detail as Record<string, unknown>).reason
        : undefined,
    )
    .find((value) => typeof value === 'string');
  return {
    message: typeof record.message === 'string' ? record.message : undefined,
    providerCode: reason ?? record.status,
  };
}

export class GoogleProvider implements ImageProvider {
  id = 'google' as const;
  displayName = 'Google AI Studio';
  capabilities = modelCapabilityMap(googleModelSpecs);

  private authHeaders(): Record<string, string> {
    const key = resolveCredential('GEMINI_API_KEY');
    return key ? { 'x-goog-api-key': key } : {};
  }

  async submit(req: NormalizedRequest, model: string): Promise<SubmitResult> {
    const spec = googleModelSpecs.get(model);
    if (!spec || (req.inputImages?.length && !spec.capabilities.imageInput)) {
      return unsupportedModelSubmitResult(this.id);
    }

    try {
      const imageSize = resolveImageSize(req, spec.profile);
      const data = await postJsonWithInlineImageResponse(
        `${API_BASE}/${model}:generateContent`,
        buildGeminiImageRequestBody({
          prompt: req.prompt,
          inputImages: req.inputImages,
          aspectRatio: req.aspectRatio ?? spec.profile.defaultAspectRatio,
          imageSize,
        }),
        this.authHeaders(),
        {
          timeoutMs: resolveSyncImageGenerationTimeoutMs(),
          ...(imageSize === '8K' ? { maxResponseBytes: MAX_8K_INLINE_JSON_BYTES } : {}),
        },
      );
      const images = parseGeminiImages(data);
      if (images.length > 0) return { kind: 'sync', images };

      const blockReason = readGeminiBlockReason(data);
      return {
        kind: 'failed',
        error: blockReason
          ? createProviderError(400, 'Gemini declined to generate this image', false, {
              diagnostic: classifyProviderDiagnostic(this.id, { providerCode: blockReason }),
            })
          : createProviderError(500, 'No images in Gemini response', false, {
              diagnostic: classifyProviderDiagnostic(this.id, { noResult: true }),
            }),
      };
    } catch (err) {
      return {
        kind: 'failed',
        error: mapSyncProviderError(this.id, err, {
          readEnvelope: readGoogleErrorEnvelope,
          requestIdHeaders: [],
        }),
      };
    }
  }
}
