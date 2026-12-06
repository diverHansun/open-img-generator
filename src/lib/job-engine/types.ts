import type { AnnotationSet } from '../image-edit/contract';
import type { GenerationInput, GenerationInputView } from '../generation-input';
export type { GenerationInput, GenerationInputView } from '../generation-input';
import type {
  ProviderDiagnostic,
  ProviderId,
  ProviderMode,
} from '../providers/types';
import type { StorageDiagnostic } from '../errors';

export type GenerationTarget = {
  provider: ProviderId;
  model: string;
};

export type SubmitGenerationParams = {
  /** Stable browser/user intent identity used for durable admission replay. */
  clientRequestId: string;
  targets: GenerationTarget[];
  prompt: string;
  sessionId: string;
  mode?: ProviderMode;
  width?: number | null;
  height?: number | null;
  aspectRatio?: string | null;
  count?: number | null;
  negativePrompt?: string | null;
  seed?: number | null;
  quality?: string | null;
  inputs?: GenerationInput[];
  roleNote?: boolean;
  annotations?: AnnotationSet;
  providerOptions?: Record<string, unknown> | null;
};

export type GenerationStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type JobView = {
  sentPrompt?: string;
  id: string;
  provider: ProviderId;
  model: string;
  status: GenerationStatus;
  error?: {
    inputNumber?: number;
    annotationNumber?: number;
    code: string;
    message: string;
    retryable: boolean;
    diagnostic?: ProviderDiagnostic;
    storageDiagnostic?: StorageDiagnostic;
  };
  /** True only for a durable, explicitly rate-limited Provider wait. */
  waitingForProvider?: boolean;
  /** Safe local schedule metadata; never a raw Provider header. */
  nextAttemptAt?: string;
};

export type ImageView = {
  id: string;
  jobId: string;
  index: number;
  url: string | null;
  width: number | null;
  height: number | null;
  favorited: boolean;
  delivery: 'managed' | 'remote';
  availability:
    | 'available'
    | 'retention_expired'
    | 'remote_expired'
    | 'user_deleted'
    | 'storage_missing';
  removedAt: string | null;
};

export type VideoView = {
  id: string;
  jobId: string;
  index: number;
  url: string | null;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  availability: 'available' | 'retention_expired' | 'user_deleted' | 'storage_missing';
  removedAt: string | null;
};

export type GenerationView = {
  annotations?: AnnotationSet;
  inputs: GenerationInputView[];
  id: string;
  sessionId: string;
  projectId: string;
  prompt: string;
  status: GenerationStatus;
  mediaKind?: 'image' | 'video';
  createdAt: string;
  updatedAt: string;
  jobs: JobView[];
  images: ImageView[];
  videos?: VideoView[];
};
