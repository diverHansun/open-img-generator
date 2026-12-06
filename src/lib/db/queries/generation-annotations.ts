import { eq } from 'drizzle-orm';
import type { AnnotationSet } from '../../image-edit/contract';
import { assertAnnotationFormatVersion, assertAnnotationJsonSize, validateAnnotations } from '../../image-edit/validate';
import { FieldValidationError } from '../../errors';
import { db, type DbClient } from '../client';
import { generationAnnotations } from '../schema';

export function insertGenerationAnnotations(generationId: string, set: AnnotationSet, createdAt: string, tx: DbClient) {
  tx.insert(generationAnnotations).values({
    generationId, formatVersion: set.version, annotationsJson: JSON.stringify(set), createdAt,
  }).run();
}

export function getGenerationAnnotations(generationId: string, client: DbClient = db): AnnotationSet | undefined {
  const row = client.select().from(generationAnnotations).where(eq(generationAnnotations.generationId, generationId)).get();
  if (!row) return undefined;
  assertAnnotationFormatVersion(row.formatVersion);
  if (typeof row.annotationsJson !== 'string') {
    throw new FieldValidationError('Invalid stored annotations', { field: 'annotations', reason: 'invalid_json' });
  }
  assertAnnotationJsonSize(row.annotationsJson);
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.annotationsJson);
  } catch {
    throw new FieldValidationError('Invalid stored annotations', { field: 'annotations', reason: 'invalid_json' });
  }
  const set = validateAnnotations(parsed);
  if (!set) throw new FieldValidationError('Invalid stored annotations', { field: 'items', reason: 'empty' });
  return set;
}
