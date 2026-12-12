import { createUpload } from '../../../lib/library/uploads';
import { FieldValidationError } from '../../../lib/errors';
import { getRequestId, withRequestId } from '../../../lib/request-id';
import { handleApiError } from '../error-handler';
import { NextResponse } from 'next/server';

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    const projectId = new URL(request.url).searchParams.get('projectId');
    if (!projectId?.trim()) throw new FieldValidationError('Missing project', { field: 'projectId', reason: 'required' });
    return withRequestId(NextResponse.json(await createUpload(projectId, request), { status: 201 }), requestId);
  } catch (err) {
    return handleApiError(err, { structured: true, requestId });
  }
}
