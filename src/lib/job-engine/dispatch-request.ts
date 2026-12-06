import { eq } from 'drizzle-orm';
import { generations, type DbClient, type GenerationJob } from '../db';
import { FieldValidationError } from '../errors';
import { prepareInputImages } from '../media-input';
import { getModelSpec } from '../providers/model-spec-index';
import type { NormalizedRequest, ProviderId } from '../providers/types';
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
  | { ok: false; fail: 'unavailable' | 'invalid' | 'transient' | 'unsupported' | 'annotation_invalid'; inputNumber?: number };

export async function buildDispatchRequest(
  job: GenerationJob, queued: QueuedRequest, db: DbClient,
): Promise<DispatchRequestResult> {
  const { inputs, referenceImages, regionControlKind, ...request } = queued;
  // Fail closed until Stage 2c passes the rendered layer through both adapters.
  if (job.requestSnapshotVersion === ANNOTATED_SNAPSHOT_VERSION || regionControlKind) return { ok: false, fail: 'annotation_invalid' };
  if (referenceImages?.length) return { ok: false, fail: 'unsupported' };
  if (!inputs?.length) return { ok: true, request };
  const spec = getModelSpec(job.provider as ProviderId, job.model);
  if (!spec?.capabilities.imageInput || !spec.imageInputLimits) return { ok: false, fail: 'unsupported' };
  try {
    const parent = db.select({ sessionId: generations.sessionId }).from(generations)
      .where(eq(generations.id, job.generationId)).get();
    if (!parent) return { ok: false, fail: 'unavailable', inputNumber: inputs[0].number };
    const files = resolveInputFiles(inputs, parent.sessionId, db);
    const result = await prepareInputImages(files, spec.imageInputLimits);
    return result.ok
      ? { ok: true, request: { ...request, inputImages: result.images } }
      : { ok: false, fail: result.kind, inputNumber: result.inputNumber };
  } catch (error) {
    if (error instanceof FieldValidationError) return { ok: false, fail: 'unavailable', inputNumber: error.details.inputNumber };
    return { ok: false, fail: 'transient' };
  }
}
