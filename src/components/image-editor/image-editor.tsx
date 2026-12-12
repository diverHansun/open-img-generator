'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Download, Shrink, X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';

import {
  mapGenerateError,
  pinInputImage,
  withLiveInputNumber,
  type GenerateErrorPresentation,
} from '@/components/generate/generate-error';
import {
  buildAvailableModelTargets,
  clampGenerateCount,
  normalizeQuality,
  type AvailableModelTarget,
} from '@/components/generate/generate-state';
import { useLocale } from '@/components/i18n/locale-provider';
import {
  draftInputs,
  inputBlocker,
  type InputBlocker,
  type InputImageRef,
} from '@/components/input-draft/draft-state';
import { useInputDraft } from '@/components/input-draft/input-draft-provider';
import { useWorkspaceNotices } from '@/components/shell/workspace-notices';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  ANNOTATION_FORMAT_VERSION,
  DEFAULT_MARKUP_COLOR,
  type Annotation,
  type MarkupColor,
} from '@/lib/image-edit/contract';
import type { TranslationKey } from '@/lib/i18n';
import { generateRoute } from '@/lib/routes';
import {
  buildSubmitGenerationRequest,
  clearSubmissionIntent,
  deriveGenerationControls,
  getBrowserWebClientRuntime,
  resolveSubmissionIntent,
  type GenerationInput,
  type ModelPreference,
  type ProviderInfo,
  type SubmitGenerationPayload,
} from '@/lib/web-client';
import { imageDownloadUrl } from '@/lib/web-client/image-download';

import {
  annotationProblem,
  type AnnotationHistoryAction,
  type AnnotationProblem,
} from './annotation-history';
import { FIT_VIEW, type CanvasInsets, type CanvasView } from './canvas-view';
import { EditorCanvas, type CanvasFocus, type EditorTool } from './editor-canvas';
import { EditorPanel, type PanelReference } from './editor-panel';
import {
  BEFORE_KEY,
  annotationsLostOnClose,
  annotationsOn,
  createEditorState,
  editorReducer,
  versionCells,
  versionImage,
} from './editor-state';
import { VersionStrip } from './version-strip';
import styles from './image-editor.module.css';

/**
 * Entry "draft" (B) edits the main card of the shared draft; entry
 * "generated" (A) edits an existing image in the session it came from.
 */
export type EditorEntry =
  | {
      kind: 'draft';
      imageKey: string;
      number: number;
      sessionId: string;
      before: InputImageRef;
      annotations: Annotation[];
    }
  | { kind: 'generated'; sessionId: string; before: InputImageRef };

/** Model data and remembered generate settings, read once when the editor opens. */
export type EditorSetup = {
  providers: ProviderInfo[];
  preferences: ModelPreference[];
  /** Entry A's own copy of the image-to-image model selection. */
  modelKeys: string[];
  count: number;
  quality: string;
  roleNote: boolean;
  /** Generate's image-to-image ratio; entry B keeps it, entry A follows its image. */
  imageAspectRatio: string;
};

/** How the editor ended: the generations it sent, newest last. */
export type EditorResult = { generationIds: string[] };

const TITLE_INSET = 56;
const VERSION_COLUMN = 120;
const VERSION_ROW = 84;
const PANEL_GAP = 20;

const BLOCKER_KEYS = {
  empty: 'generate.input.blockEmpty',
  uploading: 'generate.input.blockUploading',
  failed: 'generate.input.blockFailed',
  'too-many': 'generate.input.blockTooMany',
} as const satisfies Record<InputBlocker['reason'], TranslationKey>;

const PROBLEM_KEYS = {
  items: 'editor.limitItems',
  comment: 'editor.limitComments',
  comments: 'editor.limitComments',
  strokes: 'editor.limitStrokes',
  points: 'editor.limitPoints',
  size: 'editor.limitSize',
} as const satisfies Record<AnnotationProblem, TranslationKey>;

function modelKey(model: AvailableModelTarget): string {
  return model.target.provider + ':' + model.target.model;
}

function downloadUrl(image: InputImageRef): string {
  return image.source === 'generated'
    ? imageDownloadUrl(image.id)
    : `/api/uploads/${encodeURIComponent(image.id)}`;
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

export function handleHistoryShortcut(
  event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'key' | 'target' | 'preventDefault'>,
  confirmOpen: boolean,
  canvasAction: (action: AnnotationHistoryAction) => void,
) {
  if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
  if (!confirmOpen && isTyping(event.target)) return;
  // Native undo can still edit the last focused textarea behind the confirmation.
  event.preventDefault();
  if (confirmOpen) return;
  canvasAction({ type: event.shiftKey ? 'redo' : 'undo' });
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = React.useState(false);
  React.useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)');
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

export function ImageEditor({
  projectId,
  entry,
  setup,
  onClose,
}: {
  projectId: string;
  entry: EditorEntry;
  setup: EditorSetup;
  onClose: (result: EditorResult) => void;
}) {
  const { t } = useLocale();
  const runtime = React.useMemo(() => getBrowserWebClientRuntime(), []);
  const router = useRouter();
  const pathname = usePathname();
  const draftContext = useInputDraft();
  const { showWorkspaceNotice } = useWorkspaceNotices();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const narrow = useNarrow();
  const isDraft = entry.kind === 'draft';
  const confirmOpen = confirmDialog !== null;
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The canvas registers its "save the open bubble" here.
  const commitBubble = React.useRef<(() => void) | null>(null);

  const [state, dispatch] = React.useReducer(
    editorReducer,
    entry,
    (value) => createEditorState(value.before, value.kind === 'draft' ? value.annotations : []),
  );
  const stateRef = React.useRef(state);
  stateRef.current = state;
  // Entry B: the annotations "完成" last saved into the draft, and on which version.
  const baseline = React.useRef({
    key: BEFORE_KEY,
    items: entry.kind === 'draft' ? entry.annotations : [],
  });

  const [tool, setTool] = React.useState<EditorTool>('comment');
  const [brushColor, setBrushColor] = React.useState<MarkupColor>(DEFAULT_MARKUP_COLOR);
  // Opens fitted to the window; pinch or wheel zooms, and "fit" returns.
  const [view, setView] = React.useState<CanvasView>(FIT_VIEW);
  const [panelHeight, setPanelHeight] = React.useState(160);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const [focus, setFocus] = React.useState<CanvasFocus | null>(null);
  // Text, or a rejected input that is named live by its current number.
  const [error, setError] = React.useState<string | GenerateErrorPresentation | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  const subscriptions = React.useRef(new Map<string, () => void>());

  // Entry A keeps its own prompt and models; entry B edits the shared draft live.
  const [localPrompt, setLocalPrompt] = React.useState('');
  const [localModelKeys, setLocalModelKeys] = React.useState(setup.modelKeys);
  const prompt = isDraft ? draftContext.draft.prompt : localPrompt;
  const setPrompt = isDraft ? draftContext.setPrompt : setLocalPrompt;
  const modelKeys = isDraft ? draftContext.draft.imageModelKeys ?? [] : localModelKeys;
  const setModelKeys = isDraft ? draftContext.setImageModels : setLocalModelKeys;

  const [count, setCount] = React.useState(setup.count);
  const [quality, setQuality] = React.useState(setup.quality);
  const [aspectRatio, setAspectRatio] = React.useState(isDraft ? setup.imageAspectRatio : '');

  React.useEffect(() => {
    const unsubscribers = subscriptions.current;
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, []);

  React.useEffect(() => {
    const node = panelRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([item]) => {
      if (item) setPanelHeight(item.contentRect.height);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const models = React.useMemo(
    () => buildAvailableModelTargets(setup.providers, setup.preferences, 'image-to-image'),
    [setup.preferences, setup.providers],
  );
  const selectedKeys = React.useMemo(() => new Set(modelKeys), [modelKeys]);
  const selectedModels = React.useMemo(
    () => models.filter((model) => selectedKeys.has(modelKey(model))),
    [models, selectedKeys],
  );
  const targets = React.useMemo(() => selectedModels.map((model) => model.target), [selectedModels]);
  const controls = React.useMemo(
    () => deriveGenerationControls(setup.providers, targets, 'image-to-image'),
    [setup.providers, targets],
  );
  const items = state.canvas.items;
  const hasAnnotations = items.length > 0;
  const toolsEnabled = selectedModels.some((model) => model.regionControl);
  const cells = versionCells(state);
  const current = versionImage(state, state.currentKey) ?? state.before;
  const references: PanelReference[] = entry.kind === 'draft'
    ? draftContext.draft.images
        .filter((image) => image.key !== entry.imageKey)
        .map((image) => ({
          key: image.key,
          number: image.number,
          url: image.previewUrl,
          unavailable: image.status === 'unavailable',
        }))
    : [];

  React.useEffect(() => {
    setCount((value) => clampGenerateCount(value, controls.maxCount));
    setQuality((value) => normalizeQuality(value, controls.qualities));
    setAspectRatio((value) => (value === '' || controls.aspectRatios.includes(value) ? value : ''));
  }, [controls.aspectRatios, controls.maxCount, controls.qualities]);

  // Annotations need region control: deselect models that cannot follow them, once, with a note.
  React.useEffect(() => {
    if (!hasAnnotations) return;
    const dropped = models.filter((model) => !model.regionControl && modelKeys.includes(modelKey(model)));
    if (dropped.length === 0) return;
    const droppedKeys = new Set(dropped.map(modelKey));
    setModelKeys(modelKeys.filter((key) => !droppedKeys.has(key)));
    for (const model of dropped) {
      showWorkspaceNotice({ variant: 'info', title: t('generate.annotationModelDropped', { model: model.displayName }) });
    }
  }, [hasAnnotations, modelKeys, models, setModelKeys, showWorkspaceNotice, t]);

  const inputs: GenerationInput[] = entry.kind === 'draft'
    ? draftInputs(draftContext.draft)
    : [{ number: 1, role: 'main', source: current.source, id: current.id }];
  const draftBlocker = entry.kind === 'draft' ? inputBlocker(draftContext.draft, controls.maxImages) : null;
  const problem = annotationProblem(items);
  const blockReason = !prompt.trim()
    ? t('editor.blockPrompt')
    : targets.length === 0
      ? t('editor.blockModels')
      : draftBlocker
        ? t(BLOCKER_KEYS[draftBlocker.reason], { max: controls.maxImages })
        : problem
          ? t(PROBLEM_KEYS[problem])
          : null;

  const canvasAction = React.useCallback(
    (action: AnnotationHistoryAction) => {
      setError(null);
      // Keep the ref current at once: a bubble saved right before submit or close must count.
      stateRef.current = editorReducer(stateRef.current, { type: 'canvas', action });
      dispatch({ type: 'canvas', action });
    },
    [],
  );

  const showLimit = React.useCallback(
    (message: TranslationKey) => showWorkspaceNotice({ variant: 'info', title: t(message) }),
    [showWorkspaceNotice, t],
  );

  const selectVersion = React.useCallback(
    (key: string) => {
      const image = versionImage(stateRef.current, key);
      if (!image || key === stateRef.current.currentKey) return;
      dispatch({ type: 'select', key });
      setView(FIT_VIEW);
      setError(null);
      // Entry B: the draft's main card becomes this version, same number and place.
      if (entry.kind === 'draft') draftContext.replaceImage(entry.imageKey, image);
    },
    [draftContext, entry],
  );

  const restore = React.useCallback(
    async (generationId: string) => {
      const submission = stateRef.current.submissions.find((item) => item.generationId === generationId);
      if (!submission) return;
      const existing = annotationsOn(stateRef.current, submission.mainKey);
      if (
        existing.length > 0 &&
        !(await confirm({
          title: t('editor.replaceAnnotations', { count: existing.length }),
          confirmLabel: t('editor.replace'),
          cancelLabel: t('editor.cancel'),
          tone: 'danger',
        }))
      ) {
        return;
      }
      if (submission.mainKey !== stateRef.current.currentKey) {
        const image = versionImage(stateRef.current, submission.mainKey);
        if (image && entry.kind === 'draft') draftContext.replaceImage(entry.imageKey, image);
        setView(FIT_VIEW);
      }
      dispatch({ type: 'restore', generationId });
      setPrompt(submission.prompt);
    },
    [confirm, draftContext, entry, setPrompt, t],
  );

  const submit = React.useCallback(async () => {
    commitBubble.current?.();
    if (blockReason || submittingRef.current) return;
    const annotations = stateRef.current.canvas.items;
    const payload: SubmitGenerationPayload = {
      prompt: prompt.trim(),
      targets,
      sessionId: entry.sessionId,
      mode: 'image-to-image',
      count,
      quality: quality || null,
      inputs,
      ...(annotations.length > 0 ? { annotations: { version: ANNOTATION_FORMAT_VERSION, items: annotations } } : {}),
      ...(setup.roleNote ? {} : { roleNote: false }),
      // An omitted ratio follows the main image.
      ...(aspectRatio ? { aspectRatio } : {}),
    };
    let checked: SubmitGenerationPayload;
    try {
      checked = buildSubmitGenerationRequest(payload, setup.providers);
    } catch {
      setError(t('generate.validationParameters'));
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const { intent } = await resolveSubmissionIntent({ projectId, sessionId: entry.sessionId, payload: checked });
      if (!mounted.current) return;
      const response = await runtime.client.submitGeneration({ ...checked, clientRequestId: intent.clientRequestId });
      clearSubmissionIntent(intent.clientRequestId);
      // Closed while the request was in flight: the generation runs on, but nothing here watches it.
      if (!mounted.current) return;
      dispatch({
        type: 'submitted',
        submission: {
          generationId: response.id,
          targets: checked.targets,
          count,
          mainKey: stateRef.current.currentKey,
          annotations,
          prompt: checked.prompt,
        },
      });
      if (entry.kind === 'draft') {
        // Sent with the request: the draft starts clean and closing needs no confirmation.
        draftContext.setAnnotations([]);
        baseline.current = { key: stateRef.current.currentKey, items: [] };
      }
      subscriptions.current.get(response.id)?.();
      subscriptions.current.set(
        response.id,
        runtime.generationPollRegistry.subscribe(response.id, {
          onUpdate: (view) => dispatch({ type: 'snapshot', view }),
        }),
      );
      // Generate's current task follows the newest generation, as it does for the prompt box.
      if (pathname.endsWith('/generate')) {
        router.replace(generateRoute(projectId, { mode: draftContext.mode, generationId: response.id }), {
          scroll: false,
        });
      }
    } catch (cause) {
      if (!mounted.current) return;
      const mapped = mapGenerateError(cause, 'submit', annotations);
      const presentation = entry.kind === 'draft' ? pinInputImage(mapped, checked.inputs) : mapped;
      const message = t(presentation.messageKey, presentation.messageValues);
      // A rejected numbered mark explains itself in its own bubble; a plain doodle has none.
      if (presentation.annotationNumber !== undefined) {
        setFocus({ index: presentation.annotationNumber - 1, error: message, nonce: Date.now() });
      } else if (presentation.inputImageId) {
        draftContext.markUnavailable(presentation.inputImageId);
        setError(presentation);
      } else {
        setError(message);
      }
    } finally {
      submittingRef.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }, [
    aspectRatio,
    blockReason,
    count,
    draftContext,
    entry,
    inputs,
    pathname,
    projectId,
    prompt,
    quality,
    router,
    runtime,
    setup.providers,
    setup.roleNote,
    t,
    targets,
  ]);

  const finish = React.useCallback(() => {
    onClose({ generationIds: stateRef.current.submissions.map((item) => item.generationId) });
  }, [onClose]);

  const done = React.useCallback(() => {
    if (entry.kind !== 'draft') return;
    commitBubble.current?.();
    draftContext.setAnnotations(stateRef.current.canvas.items);
    finish();
  }, [draftContext, entry.kind, finish]);

  const requestClose = React.useCallback(async () => {
    commitBubble.current?.();
    const latest = stateRef.current;
    // Every version counts: annotations left on another version are lost on close too.
    const saved = entry.kind === 'draft' ? baseline.current : null;
    const lost = annotationsLostOnClose(latest, saved);
    if (lost.changed) {
      const title = entry.kind === 'generated'
        ? t('editor.discardUnsubmitted', { count: lost.count })
        : lost.count > 0
          ? t('editor.discardUnsaved', { count: lost.count })
          : t('editor.discardChanges');
      const discard = await confirm({
        title,
        confirmLabel: t('editor.discard'),
        cancelLabel: t('editor.keepEditing'),
        tone: 'danger',
      });
      if (!discard) return;
      // Entry B returns to what "完成" last saved; a switched version had its annotations cleared already.
      if (saved && latest.currentKey === saved.key) draftContext.setAnnotations([...saved.items]);
    }
    finish();
  }, [confirm, draftContext, entry.kind, finish, t]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleHistoryShortcut(event, confirmOpen, canvasAction);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canvasAction, confirmOpen]);

  const showStrip = cells.length > 1;
  const insets: CanvasInsets = React.useMemo(
    () => ({
      top: TITLE_INSET + (showStrip && narrow ? VERSION_ROW : 0),
      bottom: panelHeight + PANEL_GAP * 2,
      left: showStrip && !narrow ? VERSION_COLUMN : 0,
    }),
    [narrow, panelHeight, showStrip],
  );
  // The card's number follows the prompt box live: removing a reference here renumbers it.
  const liveNumber = entry.kind === 'draft'
    ? draftContext.draft.images.find((image) => image.key === entry.imageKey)?.number ?? entry.number
    : null;
  const title = liveNumber !== null ? t('editor.titleNumbered', { number: liveNumber }) : t('editor.title');
  // A rejected input keeps naming the same image as cards renumber, and goes once that card does.
  const liveInputError =
    error !== null && typeof error !== 'string' ? withLiveInputNumber(error, draftContext.draft.images) : null;
  const errorText =
    typeof error === 'string'
      ? error
      : liveInputError
        ? t(liveInputError.messageKey, liveInputError.messageValues)
        : null;
  const staleInputError = error !== null && typeof error !== 'string' && liveInputError === null;
  React.useEffect(() => {
    if (staleInputError) setError(null);
  }, [staleInputError]);

  return (
    <>
      <DialogPrimitive.Root open>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Content
            className={styles.editor}
            // Lets workspace notices move clear of the bottom panel while the editor is open.
            data-image-editor-open=""
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              // Menus and the comment bubble close themselves first.
              if (document.querySelector('[data-editor-popover]')) return;
              void requestClose();
            }}
            // Start on the editor itself, so Space pans instead of pressing a button.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement | null)?.focus();
            }}
            onPointerDownOutside={(event) => event.preventDefault()}
            onInteractOutside={(event) => event.preventDefault()}
          >
            <DialogPrimitive.Title className={styles.title}>{title}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">{t('editor.commentHint')}</DialogPrimitive.Description>

            <EditorCanvas
              image={current}
              items={items}
              tool={tool}
              brushColor={brushColor}
              enabled={toolsEnabled}
              view={view}
              insets={insets}
              focus={focus}
              shortcuts={!confirmOpen}
              commitRef={commitBubble}
              onViewChange={setView}
              onAction={canvasAction}
              onLimit={showLimit}
            />

            <div className={styles.topActions}>
              {/* No zoom percentage: a number-free way back appears only once zoomed. */}
              {view.fit ? null : (
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={t('editor.zoomFit')}
                  title={t('editor.zoomFit')}
                  onClick={() => setView(FIT_VIEW)}
                >
                  <Shrink aria-hidden="true" />
                </button>
              )}
              <a
                className={styles.iconButton}
                href={downloadUrl(current)}
                download
                aria-label={t('editor.download')}
                title={t('editor.download')}
              >
                <Download aria-hidden="true" />
              </a>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={t('editor.close')}
                title={t('editor.close')}
                onClick={() => void requestClose()}
              >
                <X aria-hidden="true" />
              </button>
            </div>

            <div className={styles.versionDock} data-narrow={narrow || undefined}>
              <VersionStrip
                cells={cells}
                currentKey={state.currentKey}
                narrow={narrow}
                onSelect={selectVersion}
                onRestore={(generationId) => void restore(generationId)}
              />
            </div>

            <div ref={panelRef} className={styles.panelDock} style={{ left: insets.left }}>
              <EditorPanel
                showDone={isDraft}
                tool={tool}
                brushColor={brushColor}
                toolsEnabled={toolsEnabled}
                showHint={items.length === 0 && state.canvas.past.length === 0}
                canUndo={state.canvas.past.length > 0}
                canRedo={state.canvas.future.length > 0}
                canClear={hasAnnotations}
                references={references}
                prompt={prompt}
                models={models}
                selectedKeys={selectedKeys}
                hasAnnotations={hasAnnotations}
                count={count}
                maxCount={controls.maxCount}
                aspectRatios={controls.aspectRatios}
                aspectRatio={aspectRatio}
                qualities={controls.qualities}
                quality={quality}
                blockReason={blockReason}
                error={errorText}
                submitting={submitting}
                onToolChange={setTool}
                onBrushColorChange={(color) => {
                  setBrushColor(color);
                  setTool('brush');
                }}
                onUndo={() => canvasAction({ type: 'undo' })}
                onRedo={() => canvasAction({ type: 'redo' })}
                onClear={() => canvasAction({ type: 'clear' })}
                onDone={done}
                onRemoveReference={(key) => draftContext.removeImage(key)}
                onPromptChange={(value) => {
                  setPrompt(value);
                  setError(null);
                }}
                onToggleModel={(key) => {
                  setModelKeys(selectedKeys.has(key) ? modelKeys.filter((item) => item !== key) : [...modelKeys, key]);
                  setError(null);
                }}
                onCountChange={setCount}
                onAspectRatioChange={setAspectRatio}
                onQualityChange={setQuality}
                onSubmit={() => void submit()}
              />
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      {confirmDialog}
    </>
  );
}
