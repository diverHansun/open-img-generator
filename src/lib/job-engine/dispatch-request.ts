import { eq } from 'drizzle-orm';
import { generations, getGenerationAnnotations, InvalidStoredAnnotationsError, type DbClient, type GenerationJob } from '../db';
import { FieldValidationError } from '../errors';
import { compileRegionControl } from '../image-edit';
import { PREPARATION_TIMEOUT_MS, prepareInputImages, withinPreparationDeadline } from '../media-input';
import { getModelSpec } from '../providers/model-spec-index';
import type { InputImage, NormalizedRequest, ProviderId, RegionControlKind } from '../providers/types';
import { resolveInputFiles } from './inputs';
import { ANNOTATED_SNAPSHOT_VERSION, parseRequestSnapshot, type QueuedRequest } from './request-snapshot';

export function readQueuedRequest(job: GenerationJob): QueuedRequest | null {
  try {
    return parseRequestSnapshot(job.requestSnapshot, job.requestSnapshotVersion);
  } catch {
    return null;
  }
}

export type DispatchRequestResult =
  | { ok: true; request: NormalizedRequest }
  | { ok: false; fail: 'unavailable' | 'invalid' | 'transient' | 'unsupported' | 'annotation_invalid'; inputNumber?: number; annotationNumber?: number };

async function buildAnnotatedRequest(
  generationId: string, kind: RegionControlKind, request: NormalizedRequest,
  main: InputImage, deadline: number, db: DbClient,
): Promise<DispatchRequestResult> {
  let annotations;
  try {
    // The query checks both format versions and validates every stored item.
    annotations = getGenerationAnnotations(generationId, db);
  } catch (error) {
    if (error instanceof InvalidStoredAnnotationsError) {
      return { ok: false, fail: 'annotation_invalid', annotationNumber: error.annotationNumber };
    }
    // Query failures, including SQLITE_BUSY, use the pre-submit retry budget.
    return { ok: false, fail: 'transient' };
  }
  if (!annotations) return { ok: false, fail: 'annotation_invalid' };
  try {
    const size = { width: main.width, height: main.height };
    const regionControlData = await withinPreparationDeadline(deadline, () =>
      compileRegionControl(annotations, kind, size, deadline));
    return { ok: true, request: { ...request, regionControlData } };
  } catch (error) {
    if (performance.now() >= deadline || (error instanceof DOMException && error.name === 'TimeoutError')) {
      return { ok: false, fail: 'transient' };
    }
    return { ok: false, fail: 'annotation_invalid' };
  }
}

export async function buildDispatchRequest(
  job: GenerationJob, queued: QueuedRequest, db: DbClient,
): Promise<DispatchRequestResult> {
  const { inputs, referenceImages, regionControlKind, ...request } = queued;
  if (job.requestSnapshotVersion === ANNOTATED_SNAPSHOT_VERSION && (!regionControlKind || inputs?.[0]?.role !== 'main')) {
    return { ok: false, fail: 'annotation_invalid' };
  }
  if (referenceImages?.length) return { ok: false, fail: 'unsupported' };
  if (!inputs?.length) return { ok: true, request };
  const spec = getModelSpec(job.provider as ProviderId, job.model);
  if (!spec?.capabilities.imageInput || !spec.imageInputLimits) return { ok: false, fail: 'unsupported' };
  if (regionControlKind && spec.capabilities.imageInput.regionControl !== regionControlKind) return { ok: false, fail: 'unsupported' };
  const deadline = performance.now() + PREPARATION_TIMEOUT_MS;
  try {
    const parent = db.select({ sessionId: generations.sessionId }).from(generations)
      .where(eq(generations.id, job.generationId)).get();
    if (!parent) return { ok: false, fail: 'unavailable', inputNumber: inputs[0].number };
    const files = resolveInputFiles(inputs, parent.sessionId, db);
    const result = await prepareInputImages(files, spec.imageInputLimits, { deadline });
    if (!result.ok) return { ok: false, fail: result.kind, inputNumber: result.inputNumber };
    const prepared: NormalizedRequest = { ...request, inputImages: result.images };
    if (!regionControlKind) return { ok: true, request: prepared };
    return buildAnnotatedRequest(job.generationId, regionControlKind, prepared, result.images[0], deadline, db);
  } catch (error) {
    if (error instanceof FieldValidationError) return { ok: false, fail: 'unavailable', inputNumber: error.details.inputNumber };
    return { ok: false, fail: 'transient' };
  }
}
