import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';

import {
  admitGenerationWithJobs,
  getGenerationAnnotations,
  getGenerationByClientRequestId,
  getGenerationWithJobsAndImages,
  getImageAvailability,
  listFavoriteImageIds,
  listGenerationInputs,
  requestGenerationCancellation,
  deleteGenerationForHistory,
  sessions,
  type DbClient,
  type GenerationWithJobsAndImages,
} from '../db';
import {
  GenerationNotDeletableError,
  IdempotencyKeyReusedError,
  NotFoundError,
  OutcomeUnknownDeleteConfirmationRequiredError,
  ValidationError,
} from '../errors';
import { assertStorageWritable, removeStoredFile } from '../storage';
import type { AnnotationSet } from '../image-edit/contract';
import { composeAnnotationNote } from '../image-edit';
import * as prompt from '../prompt';
import { getById } from '../providers';
import type { ProviderCapabilities } from '../providers';
import { toSafeJobError } from './job-error';
import { advance, cleanupStagedResultSnapshot } from './lifecycle';
import { hashGenerationPayload, normalizeClientRequestId } from './idempotency';
import {
  ANNOTATED_SNAPSHOT_VERSION,
  createRequestSnapshot,
  type QueuedRequest,
  REQUEST_SNAPSHOT_VERSION,
} from './request-snapshot';
import type {
  GenerationInput,
  GenerationStatus,
  GenerationTarget,
  GenerationView,
  SubmitGenerationParams,
} from './types';
import { readQueuedRequest } from './dispatch-request';
import { closestAspectRatio, mainDimensions } from './inputs';
import { submissionAnnotations, validate } from './validator';

export type SubmitResult = {
  generationId: string;
  status: GenerationStatus;
  replayed: boolean;
};

export type OrchestratorContext = {
  db: DbClient;
};

const DETAIL_ADVANCE_BATCH_SIZE = 16;

async function advanceJobsInBatches(
  jobs: GenerationWithJobsAndImages['jobs'],
  client: DbClient,
): Promise<void> {
  for (let offset = 0; offset < jobs.length; offset += DETAIL_ADVANCE_BATCH_SIZE) {
    await Promise.allSettled(
      jobs
        .slice(offset, offset + DETAIL_ADVANCE_BATCH_SIZE)
        .filter(job => job.phase !== 'queued' || job.providerHandle ||
          (job.requestSnapshotVersion !== ANNOTATED_SNAPSHOT_VERSION && !readQueuedRequest(job)?.inputs?.length))
        .map((job) => advance(job, client)),
    );
  }
}

function buildNormalizedRequest(
  params: SubmitGenerationParams,
  processedPrompt: string,
  capabilities: ProviderCapabilities,
  inputs: GenerationInput[],
  main: Awaited<ReturnType<typeof mainDimensions>>,
): QueuedRequest {
  return {
    prompt: processedPrompt,
    mode: params.mode,
    width: params.width ?? undefined,
    height: params.height ?? undefined,
    aspectRatio: params.aspectRatio ?? (params.width == null && params.height == null
      ? closestAspectRatio(main, capabilities.supportedAspectRatios) : undefined),
    count: params.count ?? undefined,
    negativePrompt: params.negativePrompt ?? undefined,
    seed: capabilities.supportsSeed ? params.seed ?? undefined : undefined,
    quality: params.quality ?? undefined,
    ...(inputs.length ? { inputs } : {}),
    providerOptions: params.providerOptions ?? undefined,
  };
}

function buildDurableJobs(
  params: SubmitGenerationParams,
  annotations: AnnotationSet | undefined,
  generationId: string,
  now: string,
  inputs: GenerationInput[],
  main: Awaited<ReturnType<typeof mainDimensions>>,
) {
  const mainPrompt = prompt.process(params.prompt);
  const roleNote = inputs.length && params.roleNote !== false ? prompt.buildRoleNote(inputs) : undefined;
  return params.targets.map((target) => {
    const provider = getById(target.provider);
    const capabilities = provider?.capabilities.get(target.model);
    // validate() ran immediately before this construction. Treat a mutable
    // registry changing inside that tiny window as a validation failure rather
    // than writing a queued job that cannot reconstruct its request.
    if (!provider || !capabilities) {
      throw new ValidationError('Provider configuration changed during admission');
    }
    const regionControlKind = annotations ? capabilities.imageInput?.regionControl : undefined;
    if (annotations && !regionControlKind) throw new ValidationError('Region control changed during admission');
    const processedPrompt = prompt.composeSentPrompt({
      main: mainPrompt, roleNote,
      annotationNote: annotations && regionControlKind ? composeAnnotationNote(annotations, regionControlKind) : undefined,
    });
    const version = regionControlKind ? ANNOTATED_SNAPSHOT_VERSION : REQUEST_SNAPSHOT_VERSION;
    const request = buildNormalizedRequest(params, processedPrompt, capabilities, inputs, main);
    if (regionControlKind) request.regionControlKind = regionControlKind;
    return {
      id: randomUUID(),
      generationId,
      provider: target.provider,
      model: target.model,
      status: 'pending' as const,
      phase: 'queued' as const,
      requestSnapshot: createRequestSnapshot(request, version),
      sentPrompt: inputs.length ? processedPrompt : undefined,
      requestSnapshotVersion: version,
      attemptCount: 0,
      nextPollAt: now,
      createdAt: now,
      updatedAt: now,
    };
  });
}

/**
 * Durable admission only. Provider submission is intentionally performed by
 * advance()/worker after this transaction has committed, so a lost HTTP
 * response cannot erase the only record of a billable user intent.
 */
export async function submitGeneration(
  params: SubmitGenerationParams,
  ctx: OrchestratorContext,
): Promise<SubmitResult> {
  const clientRequestId = normalizeClientRequestId(params?.clientRequestId);
  const existing = getGenerationByClientRequestId(clientRequestId, ctx.db);
  // Compare replays using the original payload. For new intents, reject oversized
  // annotations before canonicalization copies their point arrays.
  const annotations = existing ? undefined : submissionAnnotations(params.annotations);
  const requestHash = hashGenerationPayload(params);
  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new IdempotencyKeyReusedError(
        'clientRequestId was already used for a different generation payload',
      );
    }
    return {
      generationId: existing.id,
      status: existing.status as GenerationStatus,
      replayed: true,
    };
  }

  const inputs = validate(params, ctx, annotations);
  const main = await mainDimensions(inputs, params.sessionId, ctx.db);
  const now = new Date().toISOString();
  const generationId = randomUUID();
  const jobs = buildDurableJobs(params, annotations, generationId, now, inputs, main);
  const firstTarget = params.targets[0]!;
  const mediaKind = getById(firstTarget.provider)?.capabilities.get(firstTarget.model)?.mediaKind ?? 'image';
  const admission = admitGenerationWithJobs(
    {
      id: generationId,
      sessionId: params.sessionId,
      prompt: params.prompt,
      inputs,
      annotations,
      status: 'pending',
      mediaKind,
      clientRequestId,
      requestHash,
      createdAt: now,
      updatedAt: now,
    },
    jobs,
    ctx.db,
  );
  if (admission.kind === 'conflict') {
    throw new IdempotencyKeyReusedError(
      'clientRequestId was already used for a different generation payload',
    );
  }
  return {
    generationId: admission.generation.id,
    status: admission.generation.status as GenerationStatus,
    replayed: admission.kind === 'replayed',
  };
}

export async function getGeneration(
  id: string,
  ctx: OrchestratorContext,
): Promise<GenerationView> {
  let generation = getGenerationWithJobsAndImages(id, ctx.db);
  if (!generation) throw new NotFoundError(`Generation not found: ${id}`);

  // Detail is a recovery trigger when the optional worker is intentionally
  // disabled, but advance still honours persisted due times and leases.
  await advanceJobsInBatches(generation.jobs, ctx.db);
  generation = getGenerationWithJobsAndImages(id, ctx.db)!;
  return toGenerationView(generation, ctx.db);
}

/**
 * Makes cancellation visible locally in one short DB write. A worker performs
 * the best-effort remote cancellation later for jobs with a durable handle.
 */
export async function cancelGeneration(
  id: string,
  ctx: OrchestratorContext,
): Promise<GenerationView> {
  const requestedAt = new Date().toISOString();
  const { generation, cancelledSnapshots } = ctx.db.transaction((tx) => {
    const current = getGenerationWithJobsAndImages(id, tx);
    if (!current) throw new NotFoundError(`Generation not found: ${id}`);
    const cancelledSnapshots = current.jobs
      .filter((job) => (
        (job.status === 'pending' || job.status === 'running') &&
        job.cancelRequestedAt === null
      ))
      .map((job) => job.resultSnapshot);
    requestGenerationCancellation(id, requestedAt, tx);
    return {
      generation: getGenerationWithJobsAndImages(id, tx)!,
      cancelledSnapshots,
    };
  });
  for (const snapshot of cancelledSnapshots) cleanupStagedResultSnapshot(snapshot);
  return toGenerationView(generation, ctx.db);
}

export function deleteGeneration(
  id: string,
  options: { confirmUnknownOutcome?: boolean },
  ctx: OrchestratorContext,
): void {
  assertStorageWritable();
  const resources = deleteGenerationForHistory(id, options, ctx.db);
  if (resources.kind === 'not_found') {
    throw new NotFoundError(`Generation not found: ${id}`);
  }
  if (resources.kind === 'confirmation_required') {
    throw new OutcomeUnknownDeleteConfirmationRequiredError(
      'Unknown provider outcome requires explicit deletion confirmation',
    );
  }
  if (resources.kind === 'active') {
    throw new GenerationNotDeletableError(
      'Active generation cannot be deleted',
    );
  }
  for (const snapshot of resources.resultSnapshots) {
    cleanupStagedResultSnapshot(snapshot);
  }
  for (const storagePath of resources.storagePaths) {
    try {
      removeStoredFile(storagePath);
    } catch {
      // DB deletion is authoritative; orphan cleanup retries managed files.
    }
  }
}

function toGenerationView(
  generation: GenerationWithJobsAndImages,
  client: DbClient,
): GenerationView {
  const session = client
    .select({ projectId: sessions.projectId })
    .from(sessions)
    .where(eq(sessions.id, generation.sessionId))
    .get();
  if (!session) throw new NotFoundError(`Session not found: ${generation.sessionId}`);
  const annotations = getGenerationAnnotations(generation.id, client);
  const favoriteImageIds = listFavoriteImageIds(
    generation.images.map((image) => image.id),
    client,
  );
  return {
    id: generation.id,
    sessionId: generation.sessionId,
    projectId: session.projectId,
    prompt: generation.prompt,
    status: generation.status as GenerationStatus,
    mediaKind: generation.mediaKind as 'image' | 'video',
    createdAt: generation.createdAt,
    updatedAt: generation.updatedAt,
    ...(annotations && { annotations }),
    inputs: listGenerationInputs(generation.id, client),
    jobs: generation.jobs.map((job) => {
      const error = toSafeJobError(job.error);
      const waitingForProvider =
        (job.phase === 'queued' || job.phase === 'polling') &&
        (job.status === 'pending' || job.status === 'running') &&
        error?.code === 'RATE_LIMITED' &&
        error.retryable;
      return {
        id: job.id,
        provider: job.provider as GenerationView['jobs'][number]['provider'],
        model: job.model,
        status: job.status as GenerationStatus,
        error,
        ...(job.sentPrompt != null ? { sentPrompt: job.sentPrompt } : {}),
        ...(waitingForProvider
          ? {
              waitingForProvider: true,
              ...(job.nextPollAt ? { nextAttemptAt: job.nextPollAt } : {}),
            }
          : {}),
      };
    }),
    images: generation.images.map((image) => {
      const availability = getImageAvailability(image);
      return {
        id: image.id,
        jobId: image.generationJobId,
        index: image.index,
        url: availability === 'available' ? `/api/images/${image.id}` : null,
        width: image.width,
        height: image.height,
        favorited: favoriteImageIds.has(image.id),
        delivery: image.sourceKind as 'managed' | 'remote',
        availability,
        removedAt: image.removedAt,
      };
    }),
    videos: generation.videos.map((video) => ({
      id: video.id,
      jobId: video.generationJobId,
      index: video.index,
      url: video.storagePath ? `/api/videos/${video.id}` : null,
      width: video.width,
      height: video.height,
      durationSeconds: video.durationSeconds,
      availability: video.storagePath ? 'available' : (video.removalReason as 'retention_expired' | 'user_deleted' | 'storage_missing'),
      removedAt: video.removedAt,
    })),
  };
}
