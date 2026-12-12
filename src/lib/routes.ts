export const HOME_ROUTE = '/' as const;

export const WORKSPACE_SECTIONS = [
  'generate',
  'history',
  'gallery',
  'models',
  'providers',
  'settings',
] as const;

export type WorkspaceSection = (typeof WORKSPACE_SECTIONS)[number];

function workspaceRoot(projectId: string): string {
  return `/workspace/${encodeURIComponent(projectId)}`;
}

export function workspaceRoute(
  projectId: string,
  section: WorkspaceSection,
): string {
  return `${workspaceRoot(projectId)}/${section}`;
}

export function providerDetailRoute(
  projectId: string,
  providerId: string,
): string {
  return `${workspaceRoute(projectId, 'providers')}/${encodeURIComponent(providerId)}`;
}

export type GenerateMode = 'text-to-image' | 'image-to-image';

export function parseGenerateMode(value: string | null | undefined): GenerateMode {
  return value === 'image-to-image' ? 'image-to-image' : 'text-to-image';
}

/** Text-to-image is the default and stays out of the URL. */
export function generateRoute(
  projectId: string,
  options: { mode?: GenerateMode; generationId?: string | null } = {},
): string {
  const params = new URLSearchParams();
  if (options.generationId) params.set('generation', options.generationId);
  if (options.mode === 'image-to-image') params.set('mode', options.mode);
  const query = params.toString();
  return workspaceRoute(projectId, 'generate') + (query ? `?${query}` : '');
}
