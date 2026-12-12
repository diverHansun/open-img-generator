import { randomUUID } from 'node:crypto';
import { desc, eq, sql } from 'drizzle-orm';
import {
  db,
  projects,
  sessions,
  uploads,
  type DbClient,
  type Project,
} from '../db';
import { removeStoredFile } from '../storage';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { PROJECT_TITLE_MAX_LENGTH, normalizeProjectTitle } from '../project-title';

/** Create and rename share one rule: trimmed, non-empty, at most 160 chars. */
function requireTitle(title: unknown): string {
  const normalized = normalizeProjectTitle(title);
  if (normalized !== null) return normalized;
  if (typeof title === 'string' && title.trim().length > PROJECT_TITLE_MAX_LENGTH) {
    throw new ValidationError(
      `Project title must be at most ${PROJECT_TITLE_MAX_LENGTH} characters`,
    );
  }
  throw new ValidationError('Project title is required');
}

export function createProject(
  input: { title: unknown },
  client: DbClient = db,
): Project {
  const now = new Date().toISOString();
  const id = randomUUID();
  client
    .insert(projects)
    .values({ id, title: requireTitle(input.title), createdAt: now, updatedAt: now })
    .run();
  return getProject(id, client);
}

export function listProjects(client: DbClient = db): Project[] {
  return client
    .select()
    .from(projects)
    .orderBy(desc(projects.updatedAt), desc(projects.id))
    .all();
}

export function getProject(id: string, client: DbClient = db): Project {
  const project = client.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) throw new NotFoundError(`Project not found: ${id}`);
  return project;
}

export function updateProject(
  id: string,
  input: { title: unknown },
  client: DbClient = db,
): Project {
  getProject(id, client);
  const title = requireTitle(input.title);
  client
    .update(projects)
    .set({ title, updatedAt: new Date().toISOString() })
    .where(eq(projects.id, id))
    .run();
  return getProject(id, client);
}

export function deleteProject(id: string, client: DbClient = db): void {
  let removedPaths;
  try {
    removedPaths = client.transaction((tx) => {
      getProject(id, tx);
      const childCount = tx
        .select({ count: sql<number>`count(*)` })
        .from(sessions)
        .where(eq(sessions.projectId, id))
        .get()!.count;
      if (childCount > 0) {
        throw new ConflictError('Project must be empty before deletion');
      }
      const removed = tx.delete(uploads).where(eq(uploads.projectId, id)).returning({ path: uploads.storagePath }).all();
      tx.delete(projects).where(eq(projects.id, id)).run();
      return removed;
    }, { behavior: 'immediate' });
  } catch (err) {
    if (err instanceof Error && /foreign key|constraint/i.test(err.message)) {
      throw new ConflictError('Project must be empty before deletion');
    }
    throw err;
  }
  for (const { path } of removedPaths) {
    if (path) {
      try { removeStoredFile(path); } catch { /* Orphan cleanup retries after commit. */ }
    }
  }
}
