import { inArray } from 'drizzle-orm';
import type { AnnotationSet } from '../../image-edit/contract';
import { assertAnnotationFormatVersion, assertAnnotationJsonSize, validateAnnotations } from '../../image-edit/validate';
import { AppError, FieldValidationError } from '../../errors';
import { db, type DbClient } from '../client';
import { generationAnnotations } from '../schema';

export function insertGenerationAnnotations(generationId: string, set: AnnotationSet, createdAt: string, tx: DbClient) {
  tx.insert(generationAnnotations).values({
    generationId, formatVersion: set.version, annotationsJson: JSON.stringify(set), createdAt,
  }).run();
}

export class InvalidStoredAnnotationsError extends AppError {
  constructor(readonly annotationNumber?: number) {
    super('Invalid stored annotations');
  }
}

function decodeStoredAnnotations(row: typeof generationAnnotations.$inferSelect): AnnotationSet {
  try {
    assertAnnotationFormatVersion(row.formatVersion);
    if (typeof row.annotationsJson !== 'string') throw new InvalidStoredAnnotationsError();
    assertAnnotationJsonSize(row.annotationsJson);
    const parsed: unknown = JSON.parse(row.annotationsJson);
    const set = validateAnnotations(parsed);
    if (!set) throw new InvalidStoredAnnotationsError();
    return set;
  } catch (error) {
    // Stored data is a server failure. Retain only the item number for dispatch.
    if (error instanceof SyntaxError) throw new InvalidStoredAnnotationsError();
    if (error instanceof FieldValidationError) throw new InvalidStoredAnnotationsError(error.details.annotationNumber);
    throw error;
  }
}

export function getAnnotationsByGeneration(generationIds: string[], client: DbClient): Map<string, AnnotationSet> {
  const result = new Map<string, AnnotationSet>();
  if (!generationIds.length) return result;
  const rows = client.select().from(generationAnnotations)
    .where(inArray(generationAnnotations.generationId, generationIds)).all();
  for (const row of rows) result.set(row.generationId, decodeStoredAnnotations(row));
  return result;
}

export function getGenerationAnnotations(generationId: string, client: DbClient = db): AnnotationSet | undefined {
  return getAnnotationsByGeneration([generationId], client).get(generationId);
}
