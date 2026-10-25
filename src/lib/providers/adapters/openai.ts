import type {
  ImageProvider,
  NormalizedRequest,
  SubmitResult,
} from '../types';
import { createProviderError, postJsonWithInlineImageResponse } from '../http-client';
import { openaiModelSpecs, type OpenAiImageProfile } from '../capabilities/openai';
import { modelCapabilityMap, unsupportedModelSubmitResult } from '../model-spec';
import { resolveCredential } from '../../user-config';
import { resolveSyncImageGenerationTimeoutMs } from '../timeout-policy';
import { classifyProviderDiagnostic } from '../error-diagnostics';
import {
  parseOpenAiImagesResponse,
  readOpenAiErrorEnvelope,
} from '../protocols/openai-images';
import { mapSyncProviderError } from '../protocols/sync-errors';

const API_URL = 'https://api.openai.com/v1/images/generations';

function resolveSize(req: NormalizedRequest, profile: OpenAiImageProfile): string {
  if (req.aspectRatio && profile.aspectRatioSizes[req.aspectRatio]) {
    return profile.aspectRatioSizes[req.aspectRatio]!;
  }
  return profile.defaultSize;
}

function buildRequestBody(
  req: NormalizedRequest,
  model: string,
  profile: OpenAiImageProfile,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    prompt: req.prompt,
    n: req.count ?? 1,
    size: resolveSize(req, profile),
  };
  if (req.quality) body.quality = req.quality;
  for (const [key, value] of Object.entries(req.providerOptions ?? {})) {
    if (profile.allowedProviderOptions.includes(key)) body[key] = value;
  }
  return body;
}

export class OpenAiProvider implements ImageProvider {
  id = 'openai' as const;
  displayName = 'OpenAI';
  capabilities = modelCapabilityMap(openaiModelSpecs);

  private authHeaders(): Record<string, string> {
    const key = resolveCredential('OPENAI_API_KEY');
    return key ? { Authorization: `Bearer ${key}` } : {};
  }

  async submit(req: NormalizedRequest, model: string): Promise<SubmitResult> {
    const spec = openaiModelSpecs.get(model);
    if (!spec) return unsupportedModelSubmitResult(this.id);

    try {
      const data = await postJsonWithInlineImageResponse(
        API_URL,
        buildRequestBody(req, model, spec.profile),
        this.authHeaders(),
        { timeoutMs: resolveSyncImageGenerationTimeoutMs() },
      );
      const images = parseOpenAiImagesResponse(data);
      if (images.length === 0) {
        return {
          kind: 'failed',
          error: createProviderError(500, 'No images in OpenAI response', false, {
            diagnostic: classifyProviderDiagnostic(this.id, { noResult: true }),
          }),
        };
      }
      return { kind: 'sync', images };
    } catch (err) {
      return {
        kind: 'failed',
        error: mapSyncProviderError(this.id, err, {
          readEnvelope: (body) => {
            const envelope = readOpenAiErrorEnvelope(body);
            return { message: envelope.message, providerCode: envelope.code };
          },
          requestIdHeaders: ['x-request-id'],
        }),
      };
    }
  }
}
