import type {
  ImageProvider,
  NormalizedRequest,
  SubmitResult,
} from '../types';
import { createProviderError, postJsonWithInlineImageResponse } from '../http-client';
import { xaiModelSpecs, XAI_MAX_EDIT_IMAGES, type XaiImageProfile } from '../capabilities/xai';
import { modelCapabilityMap, unsupportedModelSubmitResult } from '../model-spec';
import { resolveCredential } from '../../user-config';
import { resolveSyncImageGenerationTimeoutMs } from '../timeout-policy';
import { classifyProviderDiagnostic } from '../error-diagnostics';
import { parseOpenAiImagesResponse } from '../protocols/openai-images';
import { mapSyncProviderError, type SyncErrorEnvelope } from '../protocols/sync-errors';

import { toDataUrl } from '../protocols/input-images';

const API_BASE = 'https://api.x.ai/v1/images';

function buildRequestBody(
  req: NormalizedRequest,
  model: string,
  profile: XaiImageProfile,
): Record<string, unknown> {
  const option = req.providerOptions?.resolution;
  const requestedResolution = typeof option === 'string' ? option.toLowerCase() : undefined;
  const body: Record<string, unknown> = {
    model,
    prompt: req.prompt,
    n: req.count ?? 1,
    // Fixed so results never depend on xAI's temporary hosted URLs.
    response_format: 'b64_json',
    resolution:
      typeof requestedResolution === 'string' &&
      profile.resolutions.includes(requestedResolution)
        ? requestedResolution
        : profile.defaultResolution,
  };
  if (req.aspectRatio) body.aspect_ratio = req.aspectRatio;
  if (req.quality) body.quality = req.quality;
  const images = req.inputImages?.map((image) => ({ type: 'image_url', url: toDataUrl(image) })) ?? [];
  if (images.length === 1) body.image = images[0];
  if (images.length > 1) body.images = images;
  return body;
}

/**
 * xAI errors are `{ code: "<grpc-style code>", error: "<message>" }`, unlike
 * the nested OpenAI envelope. An invalid key is reported as the generic
 * `invalid-argument`, so only a missing key is distinguishable as auth.
 */
function readXaiErrorEnvelope(body: unknown): SyncErrorEnvelope {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const record = body as Record<string, unknown>;
  return {
    message: typeof record.error === 'string' ? record.error : undefined,
    providerCode: record.code,
  };
}

export class XaiProvider implements ImageProvider {
  id = 'xai' as const;
  displayName = 'xAI';
  capabilities = modelCapabilityMap(xaiModelSpecs);

  private authHeaders(): Record<string, string> {
    const key = resolveCredential('XAI_API_KEY');
    return key ? { Authorization: `Bearer ${key}` } : {};
  }

  async submit(req: NormalizedRequest, model: string): Promise<SubmitResult> {
    const spec = xaiModelSpecs.get(model);
    if (!spec) return unsupportedModelSubmitResult(this.id);

    if ((req.inputImages?.length ?? 0) > XAI_MAX_EDIT_IMAGES) {
      return { kind: 'failed', error: createProviderError(400, 'xAI edits accept up to 5 input images', false) };
    }

    try {
      const endpoint = req.inputImages?.length ? 'edits' : 'generations';
      const data = await postJsonWithInlineImageResponse(
        `${API_BASE}/${endpoint}`,
        buildRequestBody(req, model, spec.profile),
        this.authHeaders(),
        { timeoutMs: resolveSyncImageGenerationTimeoutMs() },
      );
      const images = parseOpenAiImagesResponse(data);
      if (images.length === 0) {
        return {
          kind: 'failed',
          error: createProviderError(500, 'No images in xAI response', false, {
            diagnostic: classifyProviderDiagnostic(this.id, { noResult: true }),
          }),
        };
      }
      return { kind: 'sync', images };
    } catch (err) {
      return {
        kind: 'failed',
        error: mapSyncProviderError(this.id, err, {
          readEnvelope: readXaiErrorEnvelope,
          requestIdHeaders: ['x-request-id'],
        }),
      };
    }
  }
}
