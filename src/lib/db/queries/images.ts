import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  notExists,
  or,
} from 'drizzle-orm';
import { db, type DbClient } from '../client';
import { favorites, generationJobs, images } from '../schema';
import type { Image } from '../schema';
import { NotFoundError } from '../../errors';

export type CreateImageParams = {
  id: string;
  jobId: string;
  index: number;
  storagePath: string;
  contentType: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  createdAt: string;
};

export type CreateRemoteImageParams = {
  id: string;
  jobId: string;
  index: number;
  remoteUrl: string;
  remoteExpiresAt: string | null;
  contentType: string;
  width: number | null;
  height: number | null;
  createdAt: string;
};

export type ImageSourceKind = 'managed' | 'remote';

export const IMAGE_REMOVAL_REASONS = [
  'retention_expired',
  'remote_expired',
  'user_deleted',
  'storage_missing',
] as const;

export type ImageRemovalReason = (typeof IMAGE_REMOVAL_REASONS)[number];
export type ImageAvailability = 'available' | ImageRemovalReason;

export type RemovedImageResult = {
  storagePath: string | null;
  availability: ImageAvailability;
  removedAt: string | null;
};

export type RestoreMissingImageParams = {
  storagePath: string;
  contentType: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
};

export type PromoteRemoteImageParams = {
  storagePath: string;
  contentType: string;
  sizeBytes: number;
};

export function getImageAvailability(
  image: Pick<Image, 'storagePath' | 'remoteUrl' | 'removedAt' | 'removalReason'>,
): ImageAvailability {
  if (image.removedAt === null && (image.storagePath !== null || image.remoteUrl !== null)) return 'available';
  if (
    image.removalReason === 'retention_expired' ||
    image.removalReason === 'remote_expired' ||
    image.removalReason === 'user_deleted' ||
    image.removalReason === 'storage_missing'
  ) {
    return image.removalReason;
  }
  throw new Error('Image availability invariant is invalid');
}

export function createImage(
  params: CreateImageParams,
  client: DbClient = db,
): Image {
  client
    .insert(images)
    .values({
      id: params.id,
      generationJobId: params.jobId,
      index: params.index,
      sourceKind: 'managed',
      storagePath: params.storagePath,
      remoteUrl: null,
      remoteExpiresAt: null,
      contentType: params.contentType,
      width: params.width,
      height: params.height,
      sizeBytes: params.sizeBytes,
      createdAt: params.createdAt,
    })
    .run();
  return getImage(params.id, client);
}

export function createImageIfAbsent(
  params: CreateImageParams,
  client: DbClient = db,
): boolean {
  const result = client
    .insert(images)
    .values({
      id: params.id,
      generationJobId: params.jobId,
      index: params.index,
      sourceKind: 'managed',
      storagePath: params.storagePath,
      remoteUrl: null,
      remoteExpiresAt: null,
      contentType: params.contentType,
      width: params.width,
      height: params.height,
      sizeBytes: params.sizeBytes,
      createdAt: params.createdAt,
    })
    .onConflictDoNothing()
    .run();
  return result.changes > 0;
}

export function createRemoteImageIfAbsent(
  params: CreateRemoteImageParams,
  client: DbClient = db,
): boolean {
  return client.insert(images).values({
    id: params.id,
    generationJobId: params.jobId,
    index: params.index,
    sourceKind: 'remote',
    storagePath: null,
    remoteUrl: params.remoteUrl,
    remoteExpiresAt: params.remoteExpiresAt,
    contentType: params.contentType,
    width: params.width,
    height: params.height,
    sizeBytes: null,
    createdAt: params.createdAt,
  }).onConflictDoNothing().run().changes > 0;
}

/**
 * Removes exactly one image inserted by a losing lifecycle attempt. This is
 * intentionally keyed by both image and job so cancellation cleanup can never
 * remove a row belonging to another job; favorites cascade with the image.
 */
export function deleteImageForJob(
  id: string,
  jobId: string,
  client: DbClient = db,
): boolean {
  const result = client
    .delete(images)
    .where(and(eq(images.id, id), eq(images.generationJobId, jobId)))
    .run();
  return result.changes > 0;
}

export function imageExists(
  jobId: string,
  index: number,
  client: DbClient = db,
): boolean {
  const row = client
    .select({ id: images.id })
    .from(images)
    .where(and(eq(images.generationJobId, jobId), eq(images.index, index)))
    .get();
  return row !== undefined;
}

export function getImage(id: string, client: DbClient = db): Image {
  const row = client.select().from(images).where(eq(images.id, id)).get();
  if (!row) {
    throw new NotFoundError(`Image not found: ${id}`);
  }
  return row;
}

export function listFavoriteImageIds(
  imageIds: string[],
  client: DbClient = db,
): Set<string> {
  if (imageIds.length === 0) return new Set();
  return new Set(
    client
      .select({ imageId: favorites.imageId })
      .from(favorites)
      .where(inArray(favorites.imageId, imageIds))
      .all()
      .map((row) => row.imageId),
  );
}

export function listStoragePaths(client: DbClient = db): string[] {
  return client
    .select({ storagePath: images.storagePath })
    .from(images)
    .where(isNotNull(images.storagePath))
    .all()
    .map((row) => row.storagePath!);
}

export function listRetentionCandidates(
  cutoff: string,
  client: DbClient = db,
): Image[] {
  return client
    .select({ image: images })
    .from(images)
    .leftJoin(favorites, eq(favorites.imageId, images.id))
    .where(
      and(
        lt(images.createdAt, cutoff),
        or(isNotNull(images.storagePath), isNotNull(images.remoteUrl)),
        isNull(images.removedAt),
        isNull(favorites.id),
      ),
    )
    .all()
    .map((row) => row.image);
}

export function countRetainedFavorites(
  cutoff: string,
  client: DbClient = db,
): number {
  return client
    .select({ id: images.id })
    .from(images)
    .innerJoin(favorites, eq(favorites.imageId, images.id))
    .where(lt(images.createdAt, cutoff))
    .all().length;
}

export function listKnownRemoteExpiryCandidates(
  now: string,
  client: DbClient = db,
): Image[] {
  return client.select().from(images).where(and(
    eq(images.sourceKind, 'remote'),
    isNotNull(images.remoteUrl),
    isNotNull(images.remoteExpiresAt),
    lt(images.remoteExpiresAt, now),
    isNull(images.removedAt),
  )).all();
}

export type RemoteLocalizationCandidate = {
  id: string;
  remoteUrl: string;
  provider: string;
  model: string;
  remoteExpiresAt: string | null;
  createdAt: string;
};

/** Live remote references whose signed URL has not passed its known expiry. */
export function listRemoteLocalizationCandidates(
  now: string,
  limit: number,
  client: DbClient = db,
  after?: Pick<RemoteLocalizationCandidate, 'createdAt' | 'id'>,
): RemoteLocalizationCandidate[] {
  return client
    .select({
      id: images.id,
      remoteUrl: images.remoteUrl,
      provider: generationJobs.provider,
      model: generationJobs.model,
      remoteExpiresAt: images.remoteExpiresAt,
      createdAt: images.createdAt,
    })
    .from(images)
    .innerJoin(generationJobs, eq(images.generationJobId, generationJobs.id))
    .where(and(
      eq(images.sourceKind, 'remote'),
      isNotNull(images.remoteUrl),
      isNull(images.removedAt),
      or(isNull(images.remoteExpiresAt), gt(images.remoteExpiresAt, now)),
      after ? or(
        gt(images.createdAt, after.createdAt),
        and(eq(images.createdAt, after.createdAt), gt(images.id, after.id)),
      ) : undefined,
    ))
    .orderBy(asc(images.createdAt), asc(images.id))
    .limit(limit)
    .all()
    .filter((row): row is RemoteLocalizationCandidate => row.remoteUrl !== null);
}

/**
 * Atomically replaces a live file reference with a retention tombstone. A
 * concurrently-created favorite wins through the NOT EXISTS guard.
 */
export function markImageExpiredIfUnfavorited(
  id: string,
  removedAt: string,
  client: DbClient = db,
): RemovedImageResult | null {
  return client.transaction(
    (tx) => {
      const current = tx
        .select()
        .from(images)
        .where(eq(images.id, id))
        .get();
      if (!current || (current.storagePath === null && current.remoteUrl === null)) return null;
      const result = tx
        .update(images)
        .set({
          storagePath: null,
          remoteUrl: null,
          remoteExpiresAt: null,
          removedAt,
          removalReason: 'retention_expired',
        })
        .where(
          and(
            eq(images.id, id),
            or(isNotNull(images.storagePath), isNotNull(images.remoteUrl)),
            notExists(
              tx
                .select({ id: favorites.id })
                .from(favorites)
                .where(eq(favorites.imageId, images.id)),
            ),
          ),
        )
        .run();
      return result.changes > 0
        ? {
            storagePath: current.storagePath,
            availability: 'retention_expired',
            removedAt,
          }
        : null;
    },
    { behavior: 'immediate' },
  );
}

/** Explicit image deletion wins over favorite state but preserves history. */
export function markImageUserDeleted(
  id: string,
  removedAt: string,
  client: DbClient = db,
): RemovedImageResult | undefined {
  return client.transaction(
    (tx) => {
      const current = tx.select().from(images).where(eq(images.id, id)).get();
      if (!current) return undefined;
      tx.delete(favorites).where(eq(favorites.imageId, id)).run();
      if (current.storagePath === null) {
        if (current.remoteUrl !== null) {
          tx.update(images).set({
            remoteUrl: null,
            remoteExpiresAt: null,
            removedAt,
            removalReason: 'user_deleted',
          }).where(and(eq(images.id, id), isNotNull(images.remoteUrl)))
            .run();
        } else if (current.removalReason !== 'user_deleted') {
          tx.update(images).set({ removedAt, removalReason: 'user_deleted' })
            .where(and(eq(images.id, id), isNull(images.storagePath), isNull(images.remoteUrl)))
            .run();
        }
        return {
          storagePath: null,
          availability: 'user_deleted',
          removedAt: current.removalReason === 'user_deleted'
            ? current.removedAt
            : removedAt,
        };
      }
      const updated = tx
        .update(images)
        .set({
          storagePath: null,
          removedAt,
          removalReason: 'user_deleted',
        })
        .where(and(eq(images.id, id), isNotNull(images.storagePath)))
        .run();
      if (updated.changes === 0) {
        const winner = tx.select().from(images).where(eq(images.id, id)).get();
        return winner
          ? {
              storagePath: null,
              availability: getImageAvailability(winner),
              removedAt: winner.removedAt,
            }
          : undefined;
      }
      return {
        storagePath: current.storagePath,
        availability: 'user_deleted',
        removedAt,
      };
    },
    { behavior: 'immediate' },
  );
}

/** Reconciles a DB row whose managed file disappeared outside the app. */
export function markImageStorageMissing(
  id: string,
  removedAt: string,
  client: DbClient = db,
): RemovedImageResult | undefined {
  return client.transaction(
    (tx) => {
      const current = tx.select().from(images).where(eq(images.id, id)).get();
      if (!current) return undefined;
      if (current.sourceKind !== 'managed') {
        return {
          storagePath: null,
          availability: getImageAvailability(current),
          removedAt: current.removedAt,
        };
      }
      if (current.storagePath === null) {
        return {
          storagePath: null,
          availability: getImageAvailability(current),
          removedAt: current.removedAt,
        };
      }
      tx.update(images)
        .set({
          storagePath: null,
          removedAt,
          removalReason: 'storage_missing',
        })
        .where(and(eq(images.id, id), isNotNull(images.storagePath)))
        .run();
      return {
        storagePath: current.storagePath,
        availability: 'storage_missing',
        removedAt,
      };
    },
    { behavior: 'immediate' },
  );
}

/** Clears a known-expired Provider URL while preserving history and favorites. */
export function markRemoteImageExpired(
  id: string,
  removedAt: string,
  client: DbClient = db,
): boolean {
  return client.update(images).set({
    remoteUrl: null,
    remoteExpiresAt: null,
    removedAt,
    removalReason: 'remote_expired',
  }).where(and(
    eq(images.id, id),
    eq(images.sourceKind, 'remote'),
    isNotNull(images.remoteUrl),
  )).run().changes > 0;
}

/** Replaces a still-live remote reference with application-owned image bytes. */
export function promoteRemoteImageToManaged(
  id: string,
  params: PromoteRemoteImageParams,
  client: DbClient = db,
): boolean {
  return client.update(images).set({
    sourceKind: 'managed',
    storagePath: params.storagePath,
    remoteUrl: null,
    remoteExpiresAt: null,
    contentType: params.contentType,
    sizeBytes: params.sizeBytes,
  }).where(and(
    eq(images.id, id),
    eq(images.sourceKind, 'remote'),
    isNotNull(images.remoteUrl),
    isNull(images.removedAt),
  )).run().changes > 0;
}

/** Restores bytes only while the exact storage-missing tombstone still wins. */
export function restoreImageStorageIfMissing(
  id: string,
  params: RestoreMissingImageParams,
  client: DbClient = db,
): boolean {
  return client.update(images).set({
    sourceKind: 'managed',
    storagePath: params.storagePath,
    remoteUrl: null,
    remoteExpiresAt: null,
    contentType: params.contentType,
    width: params.width,
    height: params.height,
    sizeBytes: params.sizeBytes,
    removedAt: null,
    removalReason: null,
  }).where(and(
    eq(images.id, id),
    isNull(images.storagePath),
    eq(images.removalReason, 'storage_missing'),
  )).run().changes > 0;
}
