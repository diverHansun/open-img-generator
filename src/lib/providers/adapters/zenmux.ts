import type {
  ImageProvider,
  NormalizedRequest,
  SubmitResult,
} from '../types';
import {
  createProviderError,
  createProviderErrorFromHttpError,
  postJsonWithInlineImageResponse,
  ProviderHttpError,
} from '../http-client';
import {
  zenmuxModelSpecs,
  type ZenmuxImageProfile,
} from '../capabilities/zenmux';
import {
  modelCapabilityMap,
  unsupportedModelSubmitResult,
} from '../model-spec';
import { resolveCredential } from '../../user-config';
import { resolveSyncImageGenerationTimeoutMs } from '../timeout-policy';
import {
  classifyProviderDiagnostic,
  readProviderRequestIdFromResponse,
} from '../error-diagnostics';
import {
  buildGeminiImageRequestBody,
  parseGeminiImages,
} from '../protocols/gemini-content';
import {
  applyImagesProviderOptions,
  parseOpenAiImagesResponse,
} from '../protocols/openai-images';

type OpenAiImageProfile = Extract<ZenmuxImageProfile, { kind: 'openai-images' }>;
type GeminiImageProfile = Extract<
  ZenmuxImageProfile,
  { kind: 'gemini-generate-content' }
>;

function resolveSize(req: NormalizedRequest, profile: OpenAiImageProfile): string {
  if (req.width && req.height) {
    return `${req.width}x${req.height}`;
  }

  if (req.aspectRatio && profile.aspectRatioSizes[req.aspectRatio]) {
    return profile.aspectRatioSizes[req.aspectRatio];
  }

  return profile.defaultSize;
}

function buildRequestBody(
  req: NormalizedRequest,
  model: string,
  profile: OpenAiImageProfile,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    prompt: req.prompt,
    model,
    n: req.count ?? 1,
    size: resolveSize(req, profile),
  };

  applyImagesProviderOptions(body, req.providerOptions, profile.allowedProviderOptions);
  // The validator only admits `quality` for models that declare tiers.
  if (req.quality) body.quality = req.quality;

  return body;
}

function geminiEndpoint(profile: GeminiImageProfile): string {
  return `https://zenmux.ai/api/vertex-ai/v1/publishers/${profile.publisher}/models/${profile.apiModel}:generateContent`;
}

function buildGeminiRequestBody(
  req: NormalizedRequest,
  profile: GeminiImageProfile,
): Record<string, unknown> {
  const requestedSize = req.providerOptions?.imageSize;
  const imageSize =
    typeof requestedSize === 'string' &&
    profile.supportedImageSizes.includes(requestedSize)
      ? requestedSize
      : profile.defaultImageSize;
  return buildGeminiImageRequestBody({
    prompt: req.prompt,
    aspectRatio: req.aspectRatio ?? profile.defaultAspectRatio,
    imageSize,
  });
}

export class ZenmuxProvider implements ImageProvider {
  id = 'zenmux' as const;
  displayName = 'ZenMux';
  capabilities = modelCapabilityMap(zenmuxModelSpecs);

  private get apiKey(): string | undefined {
    return resolveCredential('ZENMUX_API_KEY');
  }

  private authHeaders(): Record<string, string> {
    const key = this.apiKey;
    return key ? { Authorization: `Bearer ${key}` } : {};
  }

  async submit(req: NormalizedRequest, model: string): Promise<SubmitResult> {
    const spec = zenmuxModelSpecs.get(model);
    if (!spec) return unsupportedModelSubmitResult(this.id);

    try {
      const isGemini = spec.profile.kind === 'gemini-generate-content';
      const url = isGemini
        ? geminiEndpoint(spec.profile)
        : 'https://zenmux.ai/api/v1/images/generations';
      const body = isGemini
        ? buildGeminiRequestBody(req, spec.profile)
        : buildRequestBody(req, model, spec.profile);
      const data = await postJsonWithInlineImageResponse(
        url,
        body,
        this.authHeaders(),
        { timeoutMs: resolveSyncImageGenerationTimeoutMs() },
      );
      const images = isGemini
        ? parseGeminiImages(data)
        : parseOpenAiImagesResponse(data);
      if (images.length === 0) {
        return {
          kind: 'failed',
          error: createProviderError(500, 'No images in zenmux response', false, {
            diagnostic: classifyProviderDiagnostic('zenmux', { noResult: true }),
          }),
        };
      }
      return { kind: 'sync', images };
    } catch (err) {
      return { kind: 'failed', error: this.mapError(err) };
    }
  }

  private mapError(err: unknown): ReturnType<typeof createProviderError> {
    if (err instanceof ProviderHttpError) {
      const body = err.body as Record<string, unknown> | null;
      const providerError =
        body && body.error && typeof body.error === 'object'
          ? (body.error as Record<string, unknown>)
          : null;
      const message =
        providerError
          ? String(providerError.message ?? err.message)
          : err.message;
      return createProviderErrorFromHttpError(err, message, {
        diagnostic: classifyProviderDiagnostic('zenmux', {
          httpStatus: err.status,
          providerCode: providerError?.type,
          providerRequestId: readProviderRequestIdFromResponse(err.body, [
            err.getHeader('x-zenmux-requestid'),
            err.getHeader('x-request-id'),
          ]),
          transportTimeout: err.status === 0 && err.retryable,
        }),
      });
    }
    if (err instanceof Error && err.name === 'TimeoutError') {
      return createProviderError(0, err.message, true, {
        disposition: 'unknown',
        diagnostic: classifyProviderDiagnostic('zenmux', { transportTimeout: true }),
      });
    }
    return createProviderError(0, err instanceof Error ? err.message : String(err), false, {
      diagnostic: classifyProviderDiagnostic('zenmux'),
    });
  }
}
