import type {
  ImageProvider,
  NormalizedRequest,
  ProviderImageRef,
  SubmitResult,
} from '../types';
import {
  postJson,
  createProviderError,
} from '../http-client';
import {
  siliconflowModelSpecs,
  type SiliconFlowImageProfile,
} from '../capabilities/siliconflow';
import {
  modelCapabilityMap,
  unsupportedModelSubmitResult,
} from '../model-spec';
import { resolveCredential } from '../../user-config';
import { resolveSyncImageGenerationTimeoutMs } from '../timeout-policy';
import { classifyProviderDiagnostic } from '../error-diagnostics';
import { mapSyncProviderError } from '../protocols/sync-errors';

const API_URL = 'https://api.siliconflow.cn/v1/images/generations';
const RESERVED_KEYS = new Set([
  'model',
  'prompt',
  'image_size',
  'batch_size',
  'negative_prompt',
  'seed',
]);

function resolveSize(req: NormalizedRequest, profile: SiliconFlowImageProfile): string {
  if (req.width && req.height) return `${req.width}x${req.height}`;
  return req.aspectRatio && Object.hasOwn(profile.aspectRatioSizes, req.aspectRatio)
    ? profile.aspectRatioSizes[req.aspectRatio] : profile.defaultSize;
}

function parseDimensions(size: string): { width: number | null; height: number | null } {
  const match = /^(\d+)x(\d+)$/.exec(size);
  return match
    ? { width: Number(match[1]), height: Number(match[2]) }
    : { width: null, height: null };
}

function buildRequestBody(
  req: NormalizedRequest,
  model: string,
  profile: SiliconFlowImageProfile,
  size: string,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    prompt: req.prompt,
    image_size: size,
  };
  if (profile.supportsBatchSize) body.batch_size = req.count ?? 1;
  if (req.negativePrompt) body.negative_prompt = req.negativePrompt;
  if (req.seed !== undefined) body.seed = req.seed;

  for (const [key, value] of Object.entries(req.providerOptions ?? {})) {
    if (!RESERVED_KEYS.has(key)) body[key] = value;
  }
  return body;
}

function parseImages(payload: unknown, size: string): ProviderImageRef[] {
  if (!payload || typeof payload !== 'object') return [];
  const rawImages = (payload as Record<string, unknown>).images;
  if (!Array.isArray(rawImages)) return [];
  const dimensions = parseDimensions(size);

  return rawImages.flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    const image = item as Record<string, unknown>;
    if (typeof image.url !== 'string' || image.url.length === 0) return [];
    return [{
      source: 'remote' as const,
      url: image.url,
      width: typeof image.width === 'number' ? image.width : dimensions.width,
      height: typeof image.height === 'number' ? image.height : dimensions.height,
      contentType:
        typeof image.content_type === 'string' ? image.content_type : 'image/png',
      index,
    }];
  });
}

export class SiliconFlowProvider implements ImageProvider {
  id = 'siliconflow' as const;
  displayName = 'SiliconFlow';
  capabilities = modelCapabilityMap(siliconflowModelSpecs);

  private authHeaders(): Record<string, string> {
    const key = resolveCredential('SILICONFLOW_API_KEY');
    return key ? { Authorization: `Bearer ${key}` } : {};
  }

  async submit(req: NormalizedRequest, model: string): Promise<SubmitResult> {
    const spec = siliconflowModelSpecs.get(model);
    if (!spec) return unsupportedModelSubmitResult(this.id);

    try {
      const size = resolveSize(req, spec.profile);
      if (spec.profile.allowedSizes && !spec.profile.allowedSizes.includes(size)) {
        return { kind: 'failed', error: createProviderError(400, 'MOSS-Image requires a supported pixel size', false) };
      }
      const data = await postJson(
        API_URL,
        buildRequestBody(req, model, spec.profile, size),
        this.authHeaders(),
        { timeoutMs: resolveSyncImageGenerationTimeoutMs() },
      );
      const images = parseImages(data, size);
      if (images.length === 0) {
        return {
          kind: 'failed',
          error: createProviderError(500, 'No images in SiliconFlow response', false, {
            diagnostic: classifyProviderDiagnostic('siliconflow', { noResult: true }),
          }),
        };
      }
      return { kind: 'sync', images };
    } catch (err) {
      return { kind: 'failed', error: this.mapError(err) };
    }
  }

  private mapError(err: unknown): ReturnType<typeof createProviderError> {
    return mapSyncProviderError(this.id, err, {
      readEnvelope: (body) => {
        const record = body as Record<string, unknown> | null;
        const message =
          typeof record?.message === 'string'
            ? record.message
            : typeof record?.data === 'string'
              ? record.data
              : undefined;
        return { message };
      },
      requestIdHeaders: ['x-request-id'],
    });
  }
}
