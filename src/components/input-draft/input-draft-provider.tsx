'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { useLocale } from '@/components/i18n/locale-provider';
import { useWorkspaceNotices } from '@/components/shell/workspace-notices';
import type { Annotation } from '@/lib/image-edit/contract';
import { generateRoute, parseGenerateMode, type GenerateMode } from '@/lib/routes';
import { ApiClientError, getBrowserWebClientRuntime } from '@/lib/web-client';

import {
  EMPTY_INPUT_DRAFT,
  checkInputFile,
  findGeneratedImage,
  inputDraftReducer,
  type GeneratedImageRef,
  type InputDraft,
  type InputFileRejection,
  type InputImageRef,
} from './draft-state';

/**
 * How the image editor (Batch 2) is opened. Entry "draft" edits a card of the
 * shared draft and submits to the draft's current session; entry "generated"
 * edits an existing image in the session it was generated in.
 */
export type ImageEditorRequest =
  | { entry: 'draft'; imageKey: string; sessionId: string }
  | { entry: 'generated'; image: GeneratedImageRef; sessionId: string };

export type ImageEditorHandler = (request: ImageEditorRequest) => void;

export type InputDraftContextValue = Readonly<{
  projectId: string;
  draft: InputDraft;
  /** Only meaningful on the generate page; the URL owns it. */
  mode: GenerateMode;
  /** The mode Generate last showed in this project; the sidebar link returns to it. */
  lastMode: GenerateMode;
  setMode: (mode: GenerateMode) => void;
  /** Rejected files from the latest add, shown under the prompt box. */
  rejections: readonly InputFileRejection[];
  setPrompt: (prompt: string) => void;
  addFiles: (files: readonly File[]) => void;
  retryUpload: (key: string) => void;
  removeImage: (key: string) => void;
  setMain: (key: string | null) => void;
  setAnnotations: (annotations: Annotation[]) => void;
  /** Marks the card holding this stored image as unavailable (a 400 on one input). */
  markUnavailable: (imageId: string) => void;
  setImageModels: (keys: string[]) => void;
  /** Ends a card highlight; a newer highlight (another nonce) stays. */
  clearFlash: (nonce: number) => void;
  /** Appends an already stored image; returns false when it was in the draft. */
  addGeneratedImage: (image: GeneratedImageRef) => boolean;
  /** Editor version switch: same card, number and role; annotations are cleared. */
  replaceImage: (key: string, image: InputImageRef) => void;
  /** Switches to image-to-image (navigating to Generate when elsewhere). */
  showImageMode: () => void;
  openImageEditor: (request: ImageEditorRequest) => void;
  /** The editor registers itself here; until then "编辑" shows a notice. */
  setImageEditor: (handler: ImageEditorHandler | null) => void;
}>;

const InputDraftContext = React.createContext<InputDraftContextValue | null>(null);

export function useInputDraft(): InputDraftContextValue {
  const context = React.useContext(InputDraftContext);
  if (!context) throw new Error('useInputDraft must be used inside InputDraftProvider');
  return context;
}

function uploadRejection(error: unknown, fileName: string): InputFileRejection | null {
  if (!(error instanceof ApiClientError)) return null;
  if (error.status === 415) return { fileName, reason: 'format' };
  if (error.status === 413) return { fileName, reason: 'size' };
  return null;
}

export function InputDraftProvider({
  projectId,
  children,
}: {
  projectId: string;
  children: React.ReactNode;
}) {
  const client = React.useMemo(() => getBrowserWebClientRuntime().client, []);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { t } = useLocale();
  const { showWorkspaceNotice } = useWorkspaceNotices();
  const [draft, dispatch] = React.useReducer(inputDraftReducer, EMPTY_INPUT_DRAFT);
  const [rejections, setRejections] = React.useState<InputFileRejection[]>([]);
  const files = React.useRef(new Map<string, File>());
  const uploads = React.useRef(new Map<string, AbortController>());
  const objectUrls = React.useRef(new Map<string, string>());
  const editor = React.useRef<ImageEditorHandler | null>(null);
  const draftRef = React.useRef(draft);
  draftRef.current = draft;

  const onGenerate = pathname.endsWith('/generate');
  const urlMode = parseGenerateMode(searchParams.get('mode'));
  const generationId = searchParams.get('generation');
  // Cards appear before the URL catches up with an automatic switch.
  const [pendingMode, setPendingMode] = React.useState<GenerateMode | null>(null);
  React.useEffect(() => setPendingMode(null), [urlMode, pathname]);
  const mode = onGenerate ? pendingMode ?? urlMode : urlMode;
  // In memory only: a reload is decided by the URL again.
  const [lastMode, setLastMode] = React.useState<GenerateMode>('text-to-image');
  React.useEffect(() => {
    if (onGenerate) setLastMode(mode);
  }, [mode, onGenerate]);

  React.useEffect(() => {
    const controllers = uploads.current;
    const urls = objectUrls.current;
    return () => {
      controllers.forEach((controller) => controller.abort());
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const setMode = React.useCallback(
    (next: GenerateMode) => {
      if (onGenerate && next === mode) return;
      if (onGenerate) setPendingMode(next);
      router.push(
        generateRoute(projectId, { mode: next, generationId: onGenerate ? generationId : null }),
        { scroll: false },
      );
    },
    [generationId, mode, onGenerate, projectId, router],
  );

  const showImageMode = React.useCallback(() => {
    if (onGenerate && mode === 'image-to-image') return;
    if (onGenerate) showWorkspaceNotice({ variant: 'info', title: t('generate.input.switchedToImage') });
    setMode('image-to-image');
  }, [mode, onGenerate, setMode, showWorkspaceNotice, t]);

  const forget = React.useCallback((key: string) => {
    uploads.current.get(key)?.abort();
    uploads.current.delete(key);
    files.current.delete(key);
    const url = objectUrls.current.get(key);
    if (url) URL.revokeObjectURL(url);
    objectUrls.current.delete(key);
  }, []);

  const startUpload = React.useCallback(
    (key: string, file: File) => {
      uploads.current.get(key)?.abort();
      const controller = new AbortController();
      uploads.current.set(key, controller);
      dispatch({ type: 'upload-started', key });
      client.uploadImage(projectId, file, { signal: controller.signal })
        .then((uploaded) => {
          if (controller.signal.aborted) return;
          files.current.delete(key);
          dispatch({
            type: 'upload-succeeded',
            key,
            id: uploaded.id,
            url: uploaded.url,
            width: uploaded.width,
            height: uploaded.height,
          });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          const rejection = uploadRejection(error, file.name);
          if (rejection) {
            // The server disagrees with the browser's type check: drop the card.
            forget(key);
            dispatch({ type: 'remove', key });
            setRejections((current) => [...current, rejection]);
            return;
          }
          dispatch({ type: 'upload-failed', key });
        })
        .finally(() => {
          if (uploads.current.get(key) === controller) uploads.current.delete(key);
        });
    },
    [client, forget, projectId],
  );

  const addFiles = React.useCallback(
    (list: readonly File[]) => {
      const rejected: InputFileRejection[] = [];
      let added = 0;
      for (const file of list) {
        const rejection = checkInputFile(file);
        if (rejection) {
          rejected.push(rejection);
          continue;
        }
        const key = crypto.randomUUID();
        const previewUrl = URL.createObjectURL(file);
        objectUrls.current.set(key, previewUrl);
        files.current.set(key, file);
        dispatch({ type: 'add-upload', key, previewUrl, fileName: file.name });
        startUpload(key, file);
        added += 1;
      }
      setRejections(rejected);
      if (added > 0) showImageMode();
    },
    [showImageMode, startUpload],
  );

  const retryUpload = React.useCallback(
    (key: string) => {
      const file = files.current.get(key);
      if (file) startUpload(key, file);
    },
    [startUpload],
  );

  const removeImage = React.useCallback(
    (key: string) => {
      forget(key);
      dispatch({ type: 'remove', key });
      setRejections([]);
    },
    [forget],
  );

  const addGeneratedImage = React.useCallback((image: GeneratedImageRef) => {
    const existed = Boolean(findGeneratedImage(draftRef.current, image.id));
    dispatch({ type: 'add-generated', key: crypto.randomUUID(), image });
    return !existed;
  }, []);

  const replaceImage = React.useCallback(
    (key: string, image: InputImageRef) => {
      forget(key);
      dispatch({ type: 'replace-image', key, image });
    },
    [forget],
  );

  const openImageEditor = React.useCallback(
    (request: ImageEditorRequest) => {
      if (editor.current) {
        editor.current(request);
        return;
      }
      showWorkspaceNotice({ variant: 'info', title: t('generate.input.editorPending') });
    },
    [showWorkspaceNotice, t],
  );

  const setPrompt = React.useCallback((prompt: string) => dispatch({ type: 'set-prompt', prompt }), []);
  const setMain = React.useCallback((key: string | null) => dispatch({ type: 'set-main', key }), []);
  const setAnnotations = React.useCallback(
    (annotations: Annotation[]) => dispatch({ type: 'set-annotations', annotations }),
    [],
  );
  const markUnavailable = React.useCallback(
    (imageId: string) => dispatch({ type: 'mark-unavailable', imageId }),
    [],
  );
  const setImageModels = React.useCallback(
    (keys: string[]) => dispatch({ type: 'set-image-models', keys }),
    [],
  );
  const clearFlash = React.useCallback((nonce: number) => dispatch({ type: 'clear-flash', nonce }), []);
  const setImageEditor = React.useCallback((handler: ImageEditorHandler | null) => {
    editor.current = handler;
  }, []);

  const value = React.useMemo<InputDraftContextValue>(
    () => ({
      projectId,
      draft,
      mode,
      lastMode,
      setMode,
      rejections,
      setPrompt,
      addFiles,
      retryUpload,
      removeImage,
      setMain,
      setAnnotations,
      markUnavailable,
      setImageModels,
      clearFlash,
      addGeneratedImage,
      replaceImage,
      showImageMode,
      openImageEditor,
      setImageEditor,
    }),
    [
      addFiles,
      addGeneratedImage,
      clearFlash,
      draft,
      lastMode,
      markUnavailable,
      mode,
      openImageEditor,
      projectId,
      rejections,
      removeImage,
      replaceImage,
      retryUpload,
      setAnnotations,
      setImageEditor,
      setImageModels,
      setMain,
      setMode,
      setPrompt,
      showImageMode,
    ],
  );

  return <InputDraftContext.Provider value={value}>{children}</InputDraftContext.Provider>;
}
