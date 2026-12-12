import type { Annotation, AnnotationSet } from '@/lib/image-edit/contract';
import { ANNOTATION_FORMAT_VERSION } from '@/lib/image-edit/contract';
import type { GenerationInput } from '@/lib/web-client';

/**
 * The image-to-image draft: prompt, input images and the main image's
 * annotations. It lives in page memory, one per project, and is shared by the
 * generate page and the image editor (Batch 2). Nothing here is persisted.
 */

export const INPUT_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
const INPUT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const INPUT_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp)$/i;

export type InputFileRejection = { fileName: string; reason: 'format' | 'size' };

/** Format and size are checked before a card appears; the server checks again. */
export function checkInputFile(file: Pick<File, 'name' | 'type' | 'size'>): InputFileRejection | null {
  const typed = file.type ? INPUT_IMAGE_TYPES.has(file.type) : INPUT_IMAGE_EXTENSIONS.test(file.name);
  if (!typed) return { fileName: file.name, reason: 'format' };
  if (file.size > INPUT_IMAGE_MAX_BYTES) return { fileName: file.name, reason: 'size' };
  return null;
}

export type DraftImageStatus = 'uploading' | 'ready' | 'failed' | 'unavailable';

export type DraftImage = {
  /** Local identity; stable across retries and version swaps. */
  key: string;
  /**
   * "图N": the card's place in the prompt box, always 1..N. Removing a card
   * renumbers the rest; a new card takes the next number at the end.
   */
  number: number;
  source: GenerationInput['source'];
  /** Server id once uploaded (uploads) or from the start (generated images). */
  id: string | null;
  status: DraftImageStatus;
  /** What the card shows; a local blob URL while an upload is in flight. */
  previewUrl: string;
  /** The stored image on our server, once it has one; outlives the blob URL. */
  storedUrl: string | null;
  width: number | null;
  height: number | null;
  fileName?: string;
  /** Generated images remember their session for the editor's entry rules. */
  originSessionId?: string;
};

export type InputDraft = {
  prompt: string;
  images: DraftImage[];
  mainKey: string | null;
  /** Annotations always belong to the current main image. */
  annotations: Annotation[];
  /** Image-to-image model keys; null until the generate page restores them. */
  imageModelKeys: string[] | null;
  /** Briefly highlights a card that was asked to be added twice. */
  flash: { key: string; nonce: number } | null;
};

export const EMPTY_INPUT_DRAFT: InputDraft = {
  prompt: '',
  images: [],
  mainKey: null,
  annotations: [],
  imageModelKeys: null,
  flash: null,
};

export type GeneratedImageRef = {
  id: string;
  url: string;
  width: number | null;
  height: number | null;
  sessionId?: string;
};

/** Any stored image a card can point at, e.g. an editor version or the upload it started from. */
export type InputImageRef = GeneratedImageRef & { source: GenerationInput['source'] };

export type InputDraftAction =
  | { type: 'set-prompt'; prompt: string }
  | {
      type: 'add-upload';
      key: string;
      previewUrl: string;
      fileName: string;
    }
  | { type: 'upload-started'; key: string }
  | {
      type: 'upload-succeeded';
      key: string;
      id: string;
      url: string;
      width: number | null;
      height: number | null;
    }
  | { type: 'upload-failed'; key: string }
  | { type: 'add-generated'; key: string; image: GeneratedImageRef }
  | { type: 'remove'; key: string }
  | { type: 'set-main'; key: string | null }
  | { type: 'replace-image'; key: string; image: InputImageRef }
  | { type: 'set-annotations'; annotations: Annotation[] }
  | { type: 'mark-unavailable'; imageId: string }
  | { type: 'set-image-models'; keys: string[] }
  | { type: 'clear-flash'; nonce: number };

function patchImage(
  draft: InputDraft,
  key: string,
  patch: (image: DraftImage) => DraftImage,
): InputDraft {
  let changed = false;
  const images = draft.images.map((image) => {
    if (image.key !== key) return image;
    changed = true;
    return patch(image);
  });
  return changed ? { ...draft, images } : draft;
}

/** Numbers follow card order, so they always read 1..N with no gaps. */
function renumbered(images: DraftImage[]): DraftImage[] {
  return images.map((image, index) =>
    image.number === index + 1 ? image : { ...image, number: index + 1 },
  );
}

export function findGeneratedImage(draft: InputDraft, imageId: string): DraftImage | undefined {
  return draft.images.find((image) => image.source === 'generated' && image.id === imageId);
}

export function inputDraftReducer(draft: InputDraft, action: InputDraftAction): InputDraft {
  switch (action.type) {
    case 'set-prompt':
      return { ...draft, prompt: action.prompt };
    case 'add-upload':
      return {
        ...draft,
        images: [
          ...draft.images,
          {
            key: action.key,
            number: draft.images.length + 1,
            source: 'uploaded',
            id: null,
            status: 'uploading',
            previewUrl: action.previewUrl,
            storedUrl: null,
            width: null,
            height: null,
            fileName: action.fileName,
          },
        ],
      };
    case 'upload-started':
      return patchImage(draft, action.key, (image) => ({ ...image, status: 'uploading' }));
    case 'upload-succeeded':
      return patchImage(draft, action.key, (image) => ({
        ...image,
        status: 'ready',
        id: action.id,
        storedUrl: action.url,
        width: action.width,
        height: action.height,
      }));
    case 'upload-failed':
      return patchImage(draft, action.key, (image) => ({ ...image, status: 'failed' }));
    case 'add-generated': {
      const existing = findGeneratedImage(draft, action.image.id);
      if (existing) {
        return { ...draft, flash: { key: existing.key, nonce: (draft.flash?.nonce ?? 0) + 1 } };
      }
      return {
        ...draft,
        images: [
          ...draft.images,
          {
            key: action.key,
            number: draft.images.length + 1,
            source: 'generated',
            id: action.image.id,
            status: 'ready',
            previewUrl: action.image.url,
            storedUrl: action.image.url,
            width: action.image.width,
            height: action.image.height,
            originSessionId: action.image.sessionId,
          },
        ],
      };
    }
    case 'remove': {
      if (!draft.images.some((image) => image.key === action.key)) return draft;
      const removingMain = draft.mainKey === action.key;
      return {
        ...draft,
        images: renumbered(draft.images.filter((image) => image.key !== action.key)),
        mainKey: removingMain ? null : draft.mainKey,
        annotations: removingMain ? [] : draft.annotations,
        flash: draft.flash?.key === action.key ? null : draft.flash,
      };
    }
    case 'set-main': {
      if (action.key === draft.mainKey) return draft;
      const target = action.key ? draft.images.find((image) => image.key === action.key) : null;
      if (action.key && target?.status !== 'ready') return draft;
      // Annotations are drawn on one main image and cannot follow a new one.
      return { ...draft, mainKey: action.key, annotations: [] };
    }
    case 'replace-image':
      // The editor's version switch: same card, number and role, new pixels.
      return patchImage(
        { ...draft, annotations: draft.mainKey === action.key ? [] : draft.annotations },
        action.key,
        (image) => ({
          ...image,
          source: action.image.source,
          id: action.image.id,
          status: 'ready',
          previewUrl: action.image.url,
          storedUrl: action.image.url,
          width: action.image.width,
          height: action.image.height,
          originSessionId: action.image.sessionId ?? image.originSessionId,
          fileName: undefined,
        }),
      );
    case 'set-annotations':
      return draft.mainKey ? { ...draft, annotations: action.annotations } : draft;
    case 'mark-unavailable': {
      // By stored id, not number: cards may have been renumbered since the request left.
      const target = draft.images.find((image) => image.id === action.imageId);
      if (!target) return draft;
      return patchImage(draft, target.key, (image) => ({ ...image, status: 'unavailable' }));
    }
    case 'set-image-models':
      return { ...draft, imageModelKeys: [...action.keys] };
    case 'clear-flash':
      // A later repeat restarts the highlight; only its own end may clear it.
      return draft.flash?.nonce === action.nonce ? { ...draft, flash: null } : draft;
  }
}

export type InputBlocker =
  | { reason: 'empty' }
  | { reason: 'uploading' }
  | { reason: 'failed' }
  | { reason: 'too-many'; max: number };

/** Why image-to-image cannot be submitted yet; prompt and models keep their own checks. */
export function inputBlocker(draft: InputDraft, maxImages: number): InputBlocker | null {
  if (draft.images.length === 0) return { reason: 'empty' };
  if (draft.images.some((image) => image.status === 'uploading')) return { reason: 'uploading' };
  if (draft.images.some((image) => image.status === 'failed' || image.status === 'unavailable')) {
    return { reason: 'failed' };
  }
  if (maxImages > 0 && draft.images.length > maxImages) return { reason: 'too-many', max: maxImages };
  return null;
}

/** The image count appears only near or over the limit. */
export function showsImageCount(count: number, maxImages: number): boolean {
  return maxImages > 0 && count >= Math.max(1, maxImages - 1);
}

export function mainImage(draft: InputDraft): DraftImage | null {
  return draft.images.find((image) => image.key === draft.mainKey) ?? null;
}

/**
 * Request inputs in card order; the server puts the main image first. Submit
 * waits until every card is ready, so the numbers sent are exactly 1..N.
 */
export function draftInputs(draft: InputDraft): GenerationInput[] {
  return draft.images.flatMap((image) =>
    image.status === 'ready' && image.id
      ? [{
          number: image.number,
          role: image.key === draft.mainKey ? 'main' as const : 'reference' as const,
          source: image.source,
          id: image.id,
        }]
      : [],
  );
}

export function draftAnnotations(draft: InputDraft): AnnotationSet | undefined {
  return mainImage(draft) && draft.annotations.length > 0
    ? { version: ANNOTATION_FORMAT_VERSION, items: draft.annotations }
    : undefined;
}
