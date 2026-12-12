import { providerImageMaxBytes } from '../providers/model-spec-index';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNotNull, isNull, lt, or, type SQL } from 'drizzle-orm';
import {
  db,
  favorites,
  generationJobs,
  generations,
  getGenerationJob,
  getImage,
  getImageAvailability,
  images,
  promoteRemoteImageToManaged,
  projects,
  sessions,
  type DbClient,
  type Image,
} from '../db';
import { ImageUnavailableError, NotFoundError, ValidationError } from '../errors';
import { getProject } from './projects';
import { isKnownProviderId } from '../provider-config/catalog';
import { providerRemoteHostRules } from '../media-output/remote-url';
import type { ProviderId } from '../providers/types';
import type { GalleryItem, Page } from './types';
import { downloadAndStore, removeStoredFile } from '../storage';
import type { DownloadAndStoreResult } from '../storage';

type Cursor = { createdAt: string; id: string };

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(cursor: string | undefined): Cursor | undefined {
  if (!cursor) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Cursor;
    if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string') {
      throw new Error('invalid cursor');
    }
    return parsed;
  } catch {
    throw new ValidationError('Invalid cursor');
  }
}

function favoriteQuery(client: DbClient) {
  return client
    .select({
      favoriteId: favorites.id,
      imageId: images.id,
      storagePath: images.storagePath,
      remoteUrl: images.remoteUrl,
      sourceKind: images.sourceKind,
      removedAt: images.removedAt,
      removalReason: images.removalReason,
      width: images.width,
      height: images.height,
      favoritedAt: favorites.createdAt,
      jobId: generationJobs.id,
      provider: generationJobs.provider,
      model: generationJobs.model,
      generationId: generations.id,
      prompt: generations.prompt,
      sessionId: sessions.id,
      projectId: projects.id,
      projectTitle: projects.title,
    })
    .from(favorites)
    .innerJoin(images, eq(favorites.imageId, images.id))
    .innerJoin(generationJobs, eq(images.generationJobId, generationJobs.id))
    .innerJoin(generations, eq(generationJobs.generationId, generations.id))
    .innerJoin(sessions, eq(generations.sessionId, sessions.id))
    .innerJoin(projects, eq(sessions.projectId, projects.id));
}

function toGalleryItem(row: ReturnType<ReturnType<typeof favoriteQuery>['get']>): GalleryItem {
  if (!row) throw new NotFoundError('Favorite not found');
  const availability = getImageAvailability(row);
  const {
    storagePath: _storagePath,
    remoteUrl: _remoteUrl,
    sourceKind,
    removalReason: _removalReason,
    ...item
  } = row;
  return {
    ...item,
    delivery: sourceKind as 'managed' | 'remote',
    url: availability === 'available' ? `/api/images/${row.imageId}` : null,
    availability,
  };
}

function unavailableImage(image: Image): never {
  const availability = getImageAvailability(image);
  if (availability !== 'available') throw new ImageUnavailableError(availability);
  throw new NotFoundError(`Image not found: ${image.id}`);
}

function insertFavorite(imageId: string, client: DbClient): void {
  const image = client
    .select({ id: images.id })
    .from(images)
    .where(and(
      eq(images.id, imageId),
      eq(images.sourceKind, 'managed'),
      isNotNull(images.storagePath),
      isNull(images.removedAt),
    ))
    .get();
  if (!image) unavailableImage(getImage(imageId, client));
  client.insert(favorites)
    .values({ id: randomUUID(), imageId, createdAt: new Date().toISOString() })
    .onConflictDoNothing({ target: favorites.imageId })
    .run();
}

function promoteStoredImage(
  imageId: string,
  stored: DownloadAndStoreResult,
  client: DbClient,
  onManaged?: (tx: DbClient) => void,
): boolean {
  let keepFile = false;
  try {
    keepFile = client.transaction(tx => {
      const promoted = promoteRemoteImageToManaged(imageId, stored, tx);
      if (!promoted && isRemoteImagePinRequired(imageId, tx)) unavailableImage(getImage(imageId, tx));
      onManaged?.(tx);
      return promoted;
    }, { behavior: 'immediate' });
    return keepFile;
  } finally {
    if (!keepFile) {
      try { removeStoredFile(stored.storagePath); } catch { /* Orphan cleanup retries. */ }
    }
  }
}

async function ensureManagedImage(imageId: string, client: DbClient, onManaged?: (tx: DbClient) => void) {
  const image = getImage(imageId, client);
  if (!isRemoteImagePinRequired(image)) {
    if (onManaged) client.transaction(onManaged, { behavior: 'immediate' });
    return false;
  }
  const job = getGenerationJob(image.generationJobId, client);
  const stored = await downloadAndStore(image.remoteUrl, {
    maxBytes: job ? providerImageMaxBytes(job.provider as ProviderId, job.model) : undefined,
    proxyMappedHostRules: job ? providerRemoteHostRules(job.provider as ProviderId, job.model) : [],
  });
  return promoteStoredImage(imageId, stored, client, onManaged);
}

export async function addFavorite(imageId: string, client: DbClient = db): Promise<GalleryItem> {
  await ensureManagedImage(imageId, client, tx => insertFavorite(imageId, tx));
  return getFavoriteByImageId(imageId, client);
}

export function pinRemoteImageFromServer(imageId: string, client: DbClient = db) {
  return ensureManagedImage(imageId, client);
}

export function pinRemoteImage(imageId: string, stored: DownloadAndStoreResult, client: DbClient = db) {
  return promoteStoredImage(imageId, stored, client);
}

/** Returns whether a browser relay still needs bytes for this image. */
export function isRemoteImagePinRequired(image: Image): image is Image & { remoteUrl: string };
export function isRemoteImagePinRequired(imageId: string, client?: DbClient): boolean;
export function isRemoteImagePinRequired(
  imageOrId: Image | string,
  client: DbClient = db,
): boolean {
  const image = typeof imageOrId === 'string' ? getImage(imageOrId, client) : imageOrId;
  if (
    image.sourceKind === 'managed' &&
    image.storagePath !== null &&
    image.removedAt === null
  ) {
    return false;
  }
  if (
    image.sourceKind === 'remote' &&
    image.remoteUrl !== null &&
    image.removedAt === null
  ) {
    return true;
  }
  unavailableImage(image);
}

export function getFavoriteByImageId(
  imageId: string,
  client: DbClient = db,
): GalleryItem {
  return toGalleryItem(
    favoriteQuery(client)
      .where(eq(favorites.imageId, imageId))
      .get(),
  );
}

export function removeFavorite(imageId: string, client: DbClient = db): void {
  const result = client.delete(favorites).where(eq(favorites.imageId, imageId)).run();
  if (result.changes === 0) throw new NotFoundError(`Favorite not found: ${imageId}`);
}

export function listFavorites(
  input: {
    limit?: number;
    cursor?: string;
    projectId?: string;
    provider?: string;
    sort?: string;
  },
  client: DbClient = db,
): Page<GalleryItem> {
  if (
    input.limit !== undefined &&
    (!Number.isInteger(input.limit) || input.limit < 1)
  ) {
    throw new ValidationError('limit must be a positive integer');
  }
  if (input.sort !== undefined && input.sort !== 'newest') {
    throw new ValidationError('sort must be newest');
  }
  if (input.projectId !== undefined && input.projectId.trim().length === 0) {
    throw new ValidationError('projectId must not be empty');
  }
  if (input.provider !== undefined && !isKnownProviderId(input.provider)) {
    throw new ValidationError('Unknown provider');
  }
  if (input.projectId) getProject(input.projectId, client);
  const limit = Math.min(input.limit ?? 48, 100);
  const cursor = decodeCursor(input.cursor);
  const conditions: SQL[] = [];
  if (cursor) {
    const cursorCondition = or(
      lt(favorites.createdAt, cursor.createdAt),
      and(eq(favorites.createdAt, cursor.createdAt), lt(favorites.id, cursor.id)),
    );
    if (cursorCondition) conditions.push(cursorCondition);
  }
  if (input.projectId) conditions.push(eq(projects.id, input.projectId));
  if (input.provider) conditions.push(eq(generationJobs.provider, input.provider));
  const rows = favoriteQuery(client)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(favorites.createdAt), desc(favorites.id))
    .limit(limit + 1)
    .all();
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const last = pageRows.at(-1);
  return {
    items: pageRows.map((row) => toGalleryItem(row)),
    nextCursor:
      hasMore && last
        ? encodeCursor({ createdAt: last.favoritedAt, id: last.favoriteId })
        : null,
  };
}
