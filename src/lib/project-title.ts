/**
 * Workspace (project) naming rules shared by the create form, the sidebar
 * rename field and the API. Kept dependency-free so client code can import it.
 */
export const PROJECT_TITLE_MAX_LENGTH = 160;

/** Trimmed title, or null when it is blank or over the length limit. */
export function normalizeProjectTitle(title: unknown): string | null {
  if (typeof title !== 'string') return null;
  const trimmed = title.trim();
  if (trimmed.length === 0 || trimmed.length > PROJECT_TITLE_MAX_LENGTH) return null;
  return trimmed;
}
