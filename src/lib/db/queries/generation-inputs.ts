import { inArray, sql, type SQL } from 'drizzle-orm';
import type { DbClient } from '../client';
import { FieldValidationError } from '../../errors';
import type { GenerationInput, GenerationInputView } from '../../generation-input';

type InputFile = { storagePath: string; width: number | null; height: number | null };

function availableFileQuery(input: GenerationInput, project: SQL) {
  return input.source === 'uploaded'
    ? sql`SELECT storage_path AS storagePath, width, height FROM uploads
          WHERE id = ${input.id} AND project_id = (${project}) AND removed_at IS NULL AND storage_path IS NOT NULL`
    : sql`SELECT i.storage_path AS storagePath, i.width, i.height FROM images i
          JOIN generation_jobs j ON j.id = i.generation_job_id JOIN generations g ON g.id = j.generation_id
          JOIN sessions s ON s.id = g.session_id WHERE i.id = ${input.id} AND s.project_id = (${project})
          AND i.source_kind = 'managed' AND i.removed_at IS NULL AND i.storage_path IS NOT NULL`;
}

export function lookupInputFile(input: GenerationInput, sessionId: string, client: DbClient) {
  const project = sql`SELECT project_id FROM sessions WHERE id = ${sessionId}`;
  return client.get<InputFile>(availableFileQuery(input, project));
}

export function unavailableInput(number: number) {
  return new FieldValidationError('Input image is unavailable', { field: 'inputs', reason: 'unavailable', inputNumber: number });
}

/** The immediate admission transaction owns both the availability check and this insert. */
export function insertGenerationInput(input: GenerationInput & { generationId: string }, client: DbClient): void {
  const project = sql`SELECT s.project_id FROM sessions s JOIN generations g ON g.session_id = s.id
                      WHERE g.id = ${input.generationId}`;
  try {
    const result = client.run(sql`INSERT INTO generation_inputs (generation_id, number, role, source, image_id, upload_id)
      SELECT ${input.generationId}, ${input.number}, ${input.role}, ${input.source},
             ${input.source === 'generated' ? input.id : null}, ${input.source === 'uploaded' ? input.id : null}
      WHERE EXISTS (${availableFileQuery(input, project)})`);
    if (result.changes !== 1) throw unavailableInput(input.number);
  } catch (err) {
    if (err instanceof Error && /FOREIGN KEY/i.test(err.message + String(err.cause))) throw unavailableInput(input.number);
    throw err;
  }
}

type StoredInput = Omit<GenerationInputView, 'removed' | 'url'> & {
  generationId: string;
  projectId: string | null;
  storagePath: string | null;
  contentType: string | null;
  removed: number;
};

export function listStoredGenerationInputs(generationIds: string[], client: DbClient) {
  if (!generationIds.length) return [];
  return client.all<StoredInput>(sql`
    SELECT r.generation_id AS generationId, r.number, r.role, r.source, coalesce(i.id,u.id) AS id,
      coalesce(s.project_id,u.project_id) AS projectId, coalesce(i.storage_path,u.storage_path) AS storagePath, coalesce(i.content_type,u.content_type) AS contentType,
      coalesce(i.width,u.width) AS width, coalesce(i.height,u.height) AS height,
      CASE WHEN r.source = 'uploaded' THEN u.id IS NULL OR u.removed_at IS NOT NULL
      ELSE i.id IS NULL OR i.removed_at IS NOT NULL OR i.storage_path IS NULL END AS removed
    FROM generation_inputs r LEFT JOIN images i ON i.id = r.image_id LEFT JOIN uploads u ON u.id = r.upload_id
    LEFT JOIN generation_jobs j ON j.id = i.generation_job_id LEFT JOIN generations g ON g.id = j.generation_id
    LEFT JOIN sessions s ON s.id = g.session_id
    WHERE ${inArray(sql`r.generation_id`, generationIds)} ORDER BY r.generation_id, r.number`);
}

export function listGenerationInputs(generationId: string, client: DbClient): GenerationInputView[] {
  return listStoredGenerationInputs([generationId], client).map(({ number, role, source, id, width, height, removed }) => ({
    number, role, source, id, width, height, removed: !!removed,
    url: removed ? null : `/api/${source === 'generated' ? 'images' : 'uploads'}/${id}`,
  }));
}
