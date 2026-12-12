import { and, eq, isNotNull, lt, sql } from 'drizzle-orm';
import { db, type DbClient } from '../client';
import { uploads } from '../schema';

export function listReferencedStoragePaths(client: DbClient = db): string[] {
  return client.all<{ path: string }>(sql`
    SELECT storage_path AS path FROM images WHERE storage_path IS NOT NULL
    UNION SELECT storage_path FROM videos WHERE storage_path IS NOT NULL
    UNION SELECT storage_path FROM uploads WHERE storage_path IS NOT NULL
  `).map(row => row.path);
}

const unused = sql`NOT EXISTS (SELECT 1 FROM generation_inputs WHERE upload_id = ${uploads.id})`;

export function listUnusedUploads(cutoff: string, client: DbClient) {
  return client.select({ id: uploads.id, storagePath: uploads.storagePath }).from(uploads)
    .where(and(lt(uploads.createdAt, cutoff), unused)).all();
}

export function deleteUnusedUpload(id: string, client: DbClient): boolean {
  return client.delete(uploads).where(and(eq(uploads.id, id), unused)).run().changes === 1;
}

function expired(cutoff: string) {
  return and(isNotNull(uploads.storagePath),
    sql`EXISTS (SELECT 1 FROM generation_inputs WHERE upload_id = ${uploads.id})`,
    sql`NOT EXISTS (
      SELECT 1 FROM generation_inputs i JOIN generations g ON g.id = i.generation_id
      WHERE i.upload_id = ${uploads.id} AND (g.created_at >= ${cutoff} OR g.status IN ('pending', 'running'))
    )`);
}

export function listExpiredUploads(cutoff: string, client: DbClient) {
  return client.select({ id: uploads.id, storagePath: uploads.storagePath }).from(uploads)
    .where(expired(cutoff)).all();
}

export function expireUpload(id: string, cutoff: string, now: string, client: DbClient): boolean {
  return client.update(uploads).set({ storagePath: null, removedAt: now, removalReason: 'retention_expired' })
    .where(and(eq(uploads.id, id), expired(cutoff))).run().changes === 1;
}
