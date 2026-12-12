import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db, uploads, type DbClient } from '../db';
import { ImageUnavailableError, NotFoundError } from '../errors';
import { getReadStream, removeStoredFile, storeUploadedImage } from '../storage';
import { getProject } from './projects';

export async function createUpload(projectId: string, request: Request, client: DbClient = db) {
  getProject(projectId, client);
  const stored = await storeUploadedImage(request);
  const id = randomUUID();
  try {
    client.transaction(tx => {
      getProject(projectId, tx);
      tx.insert(uploads).values({ id, projectId, ...stored, createdAt: new Date().toISOString() }).run();
    }, { behavior: 'immediate' });
  } catch (error) {
    try {
      removeStoredFile(stored.storagePath);
    } catch {
      // Orphan cleanup retries removal. Preserve the original database error.
    }
    throw error;
  }
  const { width, height, sizeBytes, contentType } = stored;
  return { id, url: `/api/uploads/${id}`, width, height, sizeBytes, contentType };
}

export function openUpload(id: string, client: DbClient = db) {
  const row = client.select().from(uploads).where(eq(uploads.id, id)).get();
  if (!row) throw new NotFoundError('Upload not found');
  if (!row.storagePath) throw new ImageUnavailableError(row.removalReason ?? 'storage_missing');
  try {
    return { contentType: row.contentType, stream: getReadStream(row.storagePath) };
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
    client.update(uploads).set({ storagePath: null, removedAt: new Date().toISOString(), removalReason: 'storage_missing' })
      .where(and(eq(uploads.id, id), eq(uploads.storagePath, row.storagePath))).run();
    throw new ImageUnavailableError('storage_missing');
  }
}
