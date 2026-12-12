import { MAX_8K_INLINE_JSON_BYTES } from '../../media-output/size-limits';
import { toDataUrl } from '../protocols/input-images';
import type {
  ImageProvider,
  NormalizedRequest,
  SubmitResult,
} from '../types';
import { createProviderError, postJsonWithInlineImageResponse } from '../http-client';
import {
  openrouterModelSpecs,
  type OpenRouterImageProfile,
} from '../capabilities/openrouter';
import { modelCapabilityMap, unsupportedModelSubmitResult } from '../model-spec';
import { resolveCredential } from '../../user-config';
import { resolveSyncImageGenerationTimeoutMs } from '../timeout-policy';
import { classifyProviderDiagnostic } from '../error-diagnostics';
import {
  applyImagesProviderOptions,
  parseOpenAiImagesResponse,
} from '../protocols/openai-images';
import { mapSyncProviderError, type SyncErrorEnvelope } from '../protocols/sync-errors';

const API_URL = 'https://openrouter.ai/api/v1/images';

function buildRequestBody(
  req: NormalizedRequest,
  model: string,
  profile: OpenRouterImageProfile,
  allowsMarkup: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = { model, prompt: req.prompt };
  if (req.inputImages?.length) {
    body.input_references = req.inputImages.map(image => ({ type: 'image_url', image_url: { url: toDataUrl(image) } }));
    if (allowsMarkup && req.regionControlData?.kind === 'markup') {
      body.markup = { type: 'image_url', image_url: { url: toDataUrl(req.regionControlData.layer) } };
    }
  }
  if (req.count && req.count > 1) body.n = req.count;
  if (profile.sendAspectRatio && req.aspectRatio) body.aspect_ratio = req.aspectRatio;
  if (profile.resolutions && profile.defaultResolution) {
    const requested = req.providerOptions?.resolution;
    body.resolution =
      typeof requested === 'string' && profile.resolutions.includes(requested)
        ? requested
        : profile.defaultResolution;
  }
  if (profile.sendQuality && req.quality) body.quality = req.quality;
  if (profile.sendSeed && req.seed !== undefined) body.seed = req.seed;
  applyImagesProviderOptions(body, req.providerOptions, profile.allowedProviderOptions);
  return body;
}

/**
 * OpenRouter errors are `{ error: { code: <http status>, message, metadata } }`.
 * Moderation stops carry `metadata.reasons`; that is the only signal mapped
 * to a code, because the numeric code merely repeats the HTTP status.
 */
function readOpenRouterErrorEnvelope(body: unknown): SyncErrorEnvelope {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const error = (body as Record<string, unknown>).error;
  if (!error || typeof error !== 'object' || Array.isArray(error)) return {};
  const record = error as Record<string, unknown>;
  const metadata = record.metadata;
  const flagged =
    metadata !== null &&
    typeof metadata === 'object' &&
    Array.isArray((metadata as Record<string, unknown>).reasons);
  return {
    message: typeof record.message === 'string' ? record.message : undefined,
    providerCode: flagged ? 'moderation_flagged' : undefined,
  };
}

export class OpenRouterProvider implements ImageProvider {
  id = 'openrouter' as const;
  displayName = 'OpenRouter';
  capabilities = modelCapabilityMap(openrouterModelSpecs);

  private authHeaders(): Record<string, string> {
    const key = resolveCredential('OPENROUTER_API_KEY');
    return key ? { Authorization: `Bearer ${key}` } : {};
  }

  async submit(req: NormalizedRequest, model: string): Promise<SubmitResult> {
    const spec = openrouterModelSpecs.get(model);
    if (!spec) return unsupportedModelSubmitResult(this.id);

    try {
      const body = buildRequestBody(req, model, spec.profile, spec.capabilities.imageInput?.regionControl === 'markup');
      const data = await postJsonWithInlineImageResponse(
        API_URL,
        body,
        this.authHeaders(),
        {
          timeoutMs: resolveSyncImageGenerationTimeoutMs(),
          ...(body.resolution === '8K' ? { maxResponseBytes: MAX_8K_INLINE_JSON_BYTES } : {}),
        },
      );
      const images = parseOpenAiImagesResponse(data);
      if (images.length === 0) {
        return {
          kind: 'failed',
          error: createProviderError(500, 'No images in OpenRouter response', false, {
            diagnostic: classifyProviderDiagnostic(this.id, { noResult: true }),
          }),
        };
      }
      return { kind: 'sync', images };
    } catch (err) {
      return {
        kind: 'failed',
        error: mapSyncProviderError(this.id, err, {
          readEnvelope: readOpenRouterErrorEnvelope,
          requestIdHeaders: [],
        }),
      };
    }
  }
}
