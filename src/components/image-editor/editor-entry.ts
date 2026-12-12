import {
  buildAvailableModelTargets,
  resolveImageModelKeys,
  restoreGenerateConfiguration,
} from '@/components/generate/generate-state';
import type { InputDraft } from '@/components/input-draft/draft-state';
import type { ImageEditorRequest } from '@/components/input-draft/input-draft-provider';
import type { ModelPreference, ProviderInfo } from '@/lib/web-client';

import type { EditorEntry, EditorResult, EditorSetup } from './image-editor';

/**
 * Freezes what the editor opens on. Entry B takes the draft card as it is now
 * (its stored URL, so later swaps never depend on a revoked blob URL) together
 * with the draft's annotations when that card is the main image.
 */
export function editorEntryFor(request: ImageEditorRequest, draft: InputDraft): EditorEntry | null {
  if (request.entry === 'generated') {
    const { id, url, width, height } = request.image;
    return {
      kind: 'generated',
      sessionId: request.sessionId,
      before: { id, url, width, height, source: 'generated' },
    };
  }
  const image = draft.images.find((item) => item.key === request.imageKey);
  if (!image || image.status !== 'ready' || !image.id) return null;
  return {
    kind: 'draft',
    imageKey: image.key,
    number: image.number,
    sessionId: request.sessionId,
    before: {
      id: image.id,
      url: image.storedUrl ?? image.previewUrl,
      width: image.width,
      height: image.height,
      source: image.source,
    },
    annotations: draft.mainKey === image.key ? [...draft.annotations] : [],
  };
}

/** Models and the remembered generate settings the editor starts from. */
export function editorSetupFor(
  providers: ProviderInfo[],
  preferences: ModelPreference[],
  storedConfiguration: string | null,
  draftModelKeys: readonly string[] | null,
): EditorSetup {
  const imageModels = buildAvailableModelTargets(providers, preferences, 'image-to-image');
  const configuration = restoreGenerateConfiguration(storedConfiguration, [], imageModels);
  return {
    providers,
    preferences,
    modelKeys: resolveImageModelKeys(draftModelKeys, configuration.imageSelectedKeys, imageModels) ?? [],
    count: configuration.count,
    quality: configuration.quality,
    roleNote: configuration.roleNote,
    imageAspectRatio: configuration.imageAspectRatio,
  };
}

/**
 * Entry A writes into the image's own session. When that is not the session
 * Generate shows, the user is told where the results went and can jump there.
 */
export function resultElsewhere(
  entry: EditorEntry,
  result: EditorResult,
  generateSessionId: string | null,
): { sessionId: string; generationId: string } | null {
  const generationId = result.generationIds.at(-1);
  if (entry.kind !== 'generated' || !generationId || entry.sessionId === generateSessionId) return null;
  return { sessionId: entry.sessionId, generationId };
}
