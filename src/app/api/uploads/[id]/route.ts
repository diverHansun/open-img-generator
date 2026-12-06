import { openUpload } from '../../../../lib/library/uploads';
import { getRequestId } from '../../../../lib/request-id';
import { handleApiError } from '../../error-handler';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { contentType, stream } = openUpload((await params).id);
    return new Response(stream as BodyInit, { headers: { 'Content-Type': contentType } });
  } catch (err) {
    return handleApiError(err, { structured: true, requestId: getRequestId(request) });
  }
}
