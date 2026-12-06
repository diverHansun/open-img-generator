import type { ProviderDiagnostic } from './error-diagnostics';

export type { ProviderDiagnostic, ProviderDiagnosticCategory } from './error-diagnostics';

/** Long enough to respect provider back-pressure without persisting raw headers. */
export const MAX_PROVIDER_RETRY_AFTER_MS = 15 * 60_000;

/** Single source for provider identity; display order lives in the registry. */
export const PROVIDER_IDS = [
  'fal',
  'zenmux',
  'siliconflow',
  'doubao',
  'qwen',
  'openai',
  'google',
  'xai',
  'openrouter',
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ProviderMode = 'text-to-image' | 'image-to-image' | 'text-to-video';

export type RegionControlData = { kind: 'markup'; layer: InputImage };
export type RegionControlKind = RegionControlData['kind'];

export type ImageInputCapability = {
  maxImages: number;
  maxCount?: number;
  regionControl?: RegionControlKind;
};

export const INPUT_IMAGE_FORMATS = ['png', 'jpeg', 'webp'] as const;
export type InputImageFormat = (typeof INPUT_IMAGE_FORMATS)[number];

/** Internal limits apply to the encoded image, including its data URL prefix when used. */
export type ImageInputLimits = Readonly<{
  encoding: 'data-url' | 'base64';
  formats: readonly InputImageFormat[];
  maxBytes: number;
  maxTotalBytes?: number;
  maxEdge?: number;
  minEdge?: number;
  maxPixels?: number;
  /** Maximum long side / short side, independent of orientation. */
  maxAspectRatio?: number;
}>;

export type InputImage = {
  bytes: Buffer;
  contentType: `image/${InputImageFormat}`;
  width: number;
  height: number;
};

export type NormalizedRequest = {
  prompt: string;
  mode?: ProviderMode;
  width?: number;
  height?: number;
  aspectRatio?: string;
  count?: number;
  negativePrompt?: string;
  seed?: number;
  /** One of the target model's `supportedQualities`. */
  quality?: string;
  inputImages?: InputImage[];
  regionControlData?: RegionControlData;
  providerOptions?: Record<string, unknown>;
};

export type ProviderImageRef = {
  source?: 'inline' | 'remote';
  url: string;
  width: number | null;
  height: number | null;
  contentType: string;
  index: number;
  revisedPrompt?: string;
};

export type ProviderVideoRef = {
  url: string;
  width: number | null;
  height: number | null;
  contentType: 'video/mp4';
  index: number;
  durationSeconds: number | null;
};

export type JobHandle = {
  providerId: ProviderId;
  model: string;
  externalId: string;
  statusUrl: string;
  responseUrl: string;
  cancelUrl: string | null;
  submittedAt: string;
};

export type ProviderErrorCode =
  | 'AUTH_FAILED'
  | 'QUOTA_EXCEEDED'
  | 'INVALID_REQUEST'
  | 'RATE_LIMITED'
  | 'PROVIDER_ERROR'
  | 'TIMEOUT'
  | 'UNKNOWN';

/**
 * Whether a provider submit can be safely attempted again.
 *
 * This is intentionally separate from `retryable`: a request that may be
 * transiently failing can still have reached a billable provider endpoint.
 */
export type ProviderRequestDisposition =
  | 'not_started'
  | 'rejected'
  | 'unknown';

export type ProviderError = {
  code: ProviderErrorCode;
  message: string;
  retryable: boolean;
  httpStatus?: number;
  disposition?: ProviderRequestDisposition;
  /** A bounded, parsed provider Retry-After value. It is never persisted raw. */
  retryAfterMs?: number;
  /**
   * Allowlisted provider metadata for safe support diagnostics. Raw upstream
   * messages, response bodies, prompt fragments, URLs, and credentials are
   * intentionally excluded from this shape.
   */
  diagnostic?: ProviderDiagnostic;
};

export type SubmitResult =
  | { kind: 'sync'; images: ProviderImageRef[] }
  | { kind: 'async'; handle: JobHandle }
  | { kind: 'failed'; error: ProviderError };

export type PollResult =
  | { status: 'pending' }
  | { status: 'running' }
  | { status: 'completed'; images: ProviderImageRef[]; videos?: ProviderVideoRef[] }
  | { status: 'failed'; error: ProviderError }
  | { status: 'cancelled' };

export type ProviderCapabilities = {
  providerId: ProviderId;
  model: string;
  displayName: string;
  modes: ProviderMode[];
  imageInput?: ImageInputCapability;
  maxCount: number;
  supportedSizes: string[];
  supportedAspectRatios: string[];
  supportsNegativePrompt: boolean;
  supportsSeed: boolean;
  /** Quality tiers accepted by the model, in display order. Absent = none. */
  supportedQualities?: string[];
  protocol: 'sync' | 'async';
  defaultSize: string;
  mediaKind?: 'image' | 'video';
};

export type ProviderInfo = {
  id: ProviderId;
  displayName: string;
  models: ProviderCapabilities[];
};

export interface ImageProvider {
  id: ProviderId;
  displayName: string;
  capabilities: Map<string, ProviderCapabilities>;
  submit(req: NormalizedRequest, model: string): Promise<SubmitResult>;
  poll?(handle: JobHandle): Promise<PollResult>;
  cancel?(handle: JobHandle): Promise<PollResult>;
}
