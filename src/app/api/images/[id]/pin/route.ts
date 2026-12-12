import { db, getGenerationJob, getImage } from '../../../../../lib/db';
import { ValidationError } from '../../../../../lib/errors';
import { isRemoteImagePinRequired, pinRemoteImage, pinRemoteImageFromServer } from '../../../../../lib/library';
import { providerImageMaxBytes } from '../../../../../lib/providers/model-spec-index';
import type { ProviderId } from '../../../../../lib/providers/types';
import { storeBrowserImageStream } from '../../../../../lib/storage';
import { handleApiError } from '../../../error-handler';

// Next can expose an empty HTTP POST as a stream even without a Content-Length.
async function isEmptyBody(request: Request): Promise<boolean> {
  if (!request.body) return true;
  const reader = request.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return true;
      if (value.byteLength) {
        await reader.cancel();
        return false;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (type === 'application/json' || (type !== 'application/octet-stream' && await isEmptyBody(request))) {
      const promoted = await pinRemoteImageFromServer(id, db);
      return new Response(null, { status: promoted ? 204 : 200 });
    }
    if (type !== 'application/octet-stream') {
      throw new ValidationError('Browser image relay requires application/octet-stream');
    }
    if (!request.body) throw new ValidationError('Browser image relay body is required');
    if (!isRemoteImagePinRequired(id, db)) return new Response(null, { status: 200 });
    const image = getImage(id, db);
    const job = getGenerationJob(image.generationJobId, db);
    const maxBytes = job && providerImageMaxBytes(job.provider as ProviderId, job.model);
    const stored = await storeBrowserImageStream(request.body, maxBytes);
    pinRemoteImage(id, stored, db);
    return new Response(null, { status: 204 });
  } catch (err) {
    return handleApiError(err, { structured: true });
  }
}
