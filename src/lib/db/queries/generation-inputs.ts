import { sql } from 'drizzle-orm';
import type { DbClient } from '../client';
import { generationInputs, images, uploads } from '../schema';
import { FieldValidationError } from '../../errors';

/** Insert only while the source still has local bytes. The caller owns the generation transaction. */
export function insertGenerationInput(input: {
  generationId: string; number: number; role: 'main' | 'reference';
  source: 'generated' | 'uploaded'; id: string;
}, client: DbClient): void {
  const uploaded = input.source === 'uploaded';
  const source = uploaded ? uploads : images;
  const result = client.run(sql`
    INSERT INTO ${generationInputs} (generation_id, number, role, source, image_id, upload_id)
    SELECT ${input.generationId}, ${input.number}, ${input.role}, ${input.source},
           ${uploaded ? null : input.id}, ${uploaded ? input.id : null}
    WHERE EXISTS (SELECT 1 FROM ${source} WHERE id = ${input.id} AND storage_path IS NOT NULL AND removed_at IS NULL)
  `);
  if (result.changes !== 1) {
    throw new FieldValidationError('Input image is unavailable', { inputNumber: input.number, reason: 'unavailable' });
  }
}
