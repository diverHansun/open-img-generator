'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';

import { createProvisionalGenerationView } from '@/components/generation/generation-view-state';
import { useLocale } from '@/components/i18n/locale-provider';
import {
  draftAnnotations,
  draftInputs,
  inputBlocker,
} from '@/components/input-draft/draft-state';
import { useInputDraft } from '@/components/input-draft/input-draft-provider';
import { useWorkspaceNotices } from '@/components/shell/workspace-notices';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import type { TranslationKey } from '@/lib/i18n';
import { generateRoute, workspaceRoute } from '@/lib/routes';
import {
  buildSubmitGenerationRequest,
  clearSubmissionIntent,
  deriveGenerationControls,
  getBrowserWebClientRuntime,
  resolutionProviderOptions,
  resolveSubmissionIntent,
  type GenerationView,
  type GenerationTarget,
  type ModelPreference,
  type ProviderInfo,
  type Session,
  type SubmitGenerationPayload,
} from '@/lib/web-client';

import { GenerateCompose } from './generate-compose';
import {
  dispatchGenerateErrorAction,
  getGenerateErrorActionLabelKey,
  mapGenerateError,
  pinInputImage,
  withLiveInputNumber,
  type GenerateErrorAction,
  type GenerateErrorPresentation,
} from './generate-error';
import {
  buildAvailableModelTargets,
  clampGenerateCount,
  createInitialGenerateTaskState,
  resolveImageModelKeys,
  generateConfigurationStorageKey,
  generateTaskReducer,
  lastSessionStorageKey,
  restoreGenerateSession,
  modelIdOfKey,
  normalizeQuality,
  normalizeResolution,
  retiredModelKeys,
  savedModelKeys,
  parseGenerateCountInput,
  restoreGenerateConfiguration,
  type GenerateConfiguration,
} from './generate-state';
import type { InputImageAction } from './prompt-composer';
import styles from './generate-screen.module.css';

type ReadyData = {
  sessions: Session[];
  providers: ProviderInfo[];
  preferences: ModelPreference[];
};

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; error: GenerateErrorPresentation }
  | { status: 'ready'; data: ReadyData };

function modelKey(target: GenerationTarget): string {
  return target.provider + ':' + target.model;
}

function rememberLastSession(projectId: string, sessionId: string): void {
  try {
    window.localStorage.setItem(lastSessionStorageKey(projectId), sessionId);
  } catch {
    // The URL still owns the workspace; this value is only a convenience hint.
  }
}

function readGenerateConfiguration(
  projectId: string,
  models: ReturnType<typeof buildAvailableModelTargets>,
  imageModels: ReturnType<typeof buildAvailableModelTargets>,
): GenerateConfiguration {
  try {
    return restoreGenerateConfiguration(
      window.localStorage.getItem(generateConfigurationStorageKey(projectId)),
      models,
      imageModels,
    );
  } catch {
    return restoreGenerateConfiguration(null, models, imageModels);
  }
}

function readSavedModelKeys(projectId: string): string[] {
  try {
    return savedModelKeys(window.localStorage.getItem(generateConfigurationStorageKey(projectId)));
  } catch {
    return [];
  }
}

function rememberGenerateConfiguration(
  projectId: string,
  configuration: GenerateConfiguration,
): void {
  try {
    window.localStorage.setItem(
      generateConfigurationStorageKey(projectId),
      JSON.stringify(configuration),
    );
  } catch {
    // Saving preferences is optional when browser storage is unavailable.
  }
}

export function GenerateScreen({
  projectId,
  initialGenerationId,
}: {
  projectId: string;
  initialGenerationId: string | null;
}) {
  const runtime = React.useMemo(() => getBrowserWebClientRuntime(), []);
  const nextRouter = useRouter();
  const { t } = useLocale();
  const { showWorkspaceNotice } = useWorkspaceNotices();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const input = useInputDraft();
  const { draft, mode } = input;
  const imageMode = mode === 'image-to-image';
  const draftRef = React.useRef(draft);
  draftRef.current = draft;
  const [loadState, setLoadState] = React.useState<LoadState>({ status: 'loading' });
  const [activeSessionId, setActiveSessionId] = React.useState('');
  const [selectedKeys, setSelectedKeys] = React.useState<Set<string>>(
    () => new Set(),
  );
  const prompt = draft.prompt;
  const setPrompt = input.setPrompt;
  const [aspectRatio, setAspectRatio] = React.useState('');
  const [imageAspectRatio, setImageAspectRatio] = React.useState('');
  const [roleNote, setRoleNote] = React.useState(true);
  const [quality, setQuality] = React.useState('');
  const [resolution, setResolution] = React.useState('');
  // Saved or in-draft model keys that were retired; named once, then forgotten.
  const [retiredDropped, setRetiredDropped] = React.useState<string[]>([]);
  const [count, setCount] = React.useState(1);
  const [countInput, setCountInput] = React.useState('1');
  const [seed, setSeed] = React.useState('');
  const [negativePrompt, setNegativePrompt] = React.useState('');
  const [formError, setFormError] = React.useState<TranslationKey | null>(null);
  const [submissionError, setSubmissionError] =
    React.useState<GenerateErrorPresentation | null>(null);
  // A rejected input is named by its number now; the error goes once its card does.
  const liveSubmissionError = React.useMemo(
    () => submissionError && withLiveInputNumber(submissionError, input.draft.images),
    [input.draft.images, submissionError],
  );
  React.useEffect(() => {
    if (submissionError && !liveSubmissionError) setSubmissionError(null);
  }, [liveSubmissionError, submissionError]);
  const [sessionBusy, setSessionBusy] = React.useState(false);
  const [sessionError, setSessionError] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [task, dispatchTask] = React.useReducer(
    generateTaskReducer,
    initialGenerationId,
    createInitialGenerateTaskState,
  );
  const submissionSequence = React.useRef(0);
  const submissionInFlight = React.useRef(false);
  const previousRouteGeneration = React.useRef(initialGenerationId);
  const loadController = React.useRef<AbortController | null>(null);
  const mounted = React.useRef(false);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      submissionSequence.current += 1;
      submissionInFlight.current = false;
    };
  }, []);

  const load = React.useCallback(() => {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoadState({ status: 'loading' });
    setSessionError(false);

    void Promise.all([
      runtime.client.listSessions(projectId, { signal: controller.signal }),
      runtime.client.listProviders({ signal: controller.signal }),
      runtime.client.listModelPreferences({ signal: controller.signal }),
    ])
      .then(async ([listedSessions, providers, preferenceResult]) => {
        if (controller.signal.aborted) return;
        const sessions =
          listedSessions.length > 0
            ? listedSessions
            : [await runtime.client.ensureInitialSession(projectId)];
        if (controller.signal.aborted) return;
        const active = restoreGenerateSession(projectId, sessions);
        const models = buildAvailableModelTargets(
          providers,
          preferenceResult.items,
        );
        const imageModels = buildAvailableModelTargets(
          providers,
          preferenceResult.items,
          'image-to-image',
        );
        const configuration = readGenerateConfiguration(projectId, models, imageModels);
        setRetiredDropped(retiredModelKeys([
          ...readSavedModelKeys(projectId),
          ...(draftRef.current.imageModelKeys ?? []),
        ]));
        setActiveSessionId(active);
        setSelectedKeys(new Set(configuration.selectedKeys));
        // Re-filter on every load: models may have been disabled since the draft chose them.
        const imageKeys = resolveImageModelKeys(
          draftRef.current.imageModelKeys,
          configuration.imageSelectedKeys,
          imageModels,
        );
        if (imageKeys) input.setImageModels(imageKeys);
        setAspectRatio(configuration.aspectRatio);
        setImageAspectRatio(configuration.imageAspectRatio);
        setRoleNote(configuration.roleNote);
        setQuality(configuration.quality);
        setResolution(configuration.resolution);
        setCount(configuration.count);
        setCountInput(String(configuration.count));
        setSeed(configuration.seed);
        setNegativePrompt(configuration.negativePrompt);
        setLoadState({
          status: 'ready',
          data: {
            sessions,
            providers,
            preferences: preferenceResult.items,
          },
        });
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setLoadState({
            status: 'error',
            error: mapGenerateError(cause, 'bootstrap'),
          });
        }
      })
      .finally(() => {
        if (loadController.current === controller) {
          loadController.current = null;
        }
      });
    // The draft setter is stable; reading it here must not reload the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, runtime]);

  React.useEffect(() => {
    load();
    return () => {
      loadController.current?.abort();
      loadController.current = null;
    };
  }, [load]);

  React.useEffect(() => {
    if (previousRouteGeneration.current === initialGenerationId) return;
    previousRouteGeneration.current = initialGenerationId;
    if (submissionInFlight.current) {
      submissionSequence.current += 1;
      submissionInFlight.current = false;
      setSubmitting(false);
    }
    if (initialGenerationId) {
      dispatchTask({ type: 'open-stage', generationId: initialGenerationId });
    } else {
      dispatchTask({ type: 'dismiss-stage' });
    }
  }, [initialGenerationId]);

  const readyData = loadState.status === 'ready' ? loadState.data : null;
  const models = React.useMemo(
    () =>
      readyData
        ? buildAvailableModelTargets(readyData.providers, readyData.preferences, mode)
        : [],
    [mode, readyData],
  );
  // Each mode remembers its own model selection.
  const imageKeys = draft.imageModelKeys;
  const activeKeys = React.useMemo(
    () => (imageMode ? new Set(imageKeys ?? []) : selectedKeys),
    [imageKeys, imageMode, selectedKeys],
  );
  const targets = React.useMemo(
    () =>
      models
        .filter((model) => activeKeys.has(modelKey(model.target)))
        .map((model) => model.target),
    [activeKeys, models],
  );
  const controls = React.useMemo(
    () => deriveGenerationControls(readyData?.providers ?? [], targets, mode),
    [mode, readyData, targets],
  );
  const hasAnnotations = imageMode && draft.mainKey !== null && draft.annotations.length > 0;
  const blocker = imageMode ? inputBlocker(draft, controls.maxImages) : null;

  // Annotations need region control: deselect models that cannot follow them.
  React.useEffect(() => {
    if (!hasAnnotations || !imageKeys) return;
    const dropped = models.filter(
      (model) => !model.regionControl && imageKeys.includes(modelKey(model.target)),
    );
    if (dropped.length === 0) return;
    const droppedKeys = new Set(dropped.map((model) => modelKey(model.target)));
    input.setImageModels(imageKeys.filter((key) => !droppedKeys.has(key)));
    for (const model of dropped) {
      showWorkspaceNotice({
        variant: 'info',
        title: t('generate.annotationModelDropped', { model: model.displayName }),
      });
    }
  }, [hasAnnotations, imageKeys, input, models, showWorkspaceNotice, t]);

  React.useEffect(() => {
    // Each mode keeps its own ratio; switching back restores the text-to-image one.
    if (imageMode) {
      setImageAspectRatio((current) =>
        current === '' || controls.aspectRatios.includes(current) ? current : '',
      );
    } else {
      setAspectRatio((current) => {
        if (controls.aspectRatios.includes(current)) return current;
        return controls.aspectRatios.includes('1:1')
          ? '1:1'
          : controls.aspectRatios[0] ?? '';
      });
    }
    setQuality((current) => normalizeQuality(current, controls.qualities));
    setResolution((current) => normalizeResolution(current, controls.resolution));
    const normalizedCount = clampGenerateCount(count, controls.maxCount);
    if (normalizedCount !== count) {
      setCount(normalizedCount);
      setCountInput(String(normalizedCount));
    }
  }, [
    controls.aspectRatios,
    controls.qualities,
    controls.resolution,
    controls.maxCount,
    count,
    imageMode,
  ]);

  React.useEffect(() => {
    if (retiredDropped.length === 0) return;
    for (const key of retiredDropped) {
      showWorkspaceNotice({
        variant: 'info',
        title: t('generate.retiredModelDropped', { model: modelIdOfKey(key) }),
      });
    }
    setRetiredDropped([]);
  }, [retiredDropped, showWorkspaceNotice, t]);

  React.useEffect(() => {
    if (!readyData) return;
    rememberGenerateConfiguration(projectId, {
      selectedKeys: [...selectedKeys],
      imageSelectedKeys: imageKeys,
      aspectRatio,
      imageAspectRatio,
      roleNote,
      quality,
      resolution,
      count,
      seed,
      negativePrompt,
    });
  }, [
    aspectRatio,
    count,
    imageAspectRatio,
    imageKeys,
    negativePrompt,
    projectId,
    quality,
    readyData,
    resolution,
    roleNote,
    seed,
    selectedKeys,
  ]);

  const changeSession = React.useCallback(
    (id: string) => {
      setActiveSessionId(id);
      rememberLastSession(projectId, id);
      setSessionError(false);
      setSubmissionError(null);
    },
    [projectId],
  );

  const createSession = React.useCallback(async (): Promise<Session | null> => {
    if (!readyData || sessionBusy) return null;
    setSessionBusy(true);
    setSessionError(false);
    try {
      // The server may hand back the existing empty draft and fold away
      // duplicates, so take its list rather than prepending blindly.
      const created = await runtime.client.createSession(projectId);
      const listed = await runtime.client
        .listSessions(projectId)
        .catch(() => null);
      if (!mounted.current) return null;
      setLoadState((current) =>
        current.status === 'ready'
          ? {
              status: 'ready',
              data: {
                ...current.data,
                sessions: listed ?? [
                  created,
                  ...current.data.sessions.filter((item) => item.id !== created.id),
                ],
              },
            }
          : current,
      );
      changeSession(created.id);
      return created;
    } catch {
      if (mounted.current) setSessionError(true);
      return null;
    } finally {
      if (mounted.current) setSessionBusy(false);
    }
  }, [changeSession, projectId, readyData, runtime, sessionBusy]);

  const removeSession = React.useCallback(
    async (deletedId: string) => {
      if (!readyData) return;
      let remaining = readyData.sessions.filter((item) => item.id !== deletedId);
      if (remaining.length === 0) {
        try {
          remaining = [await runtime.client.ensureInitialSession(projectId)];
        } catch {
          if (mounted.current) setSessionError(true);
        }
      }
      if (!mounted.current) return;
      setLoadState((current) =>
        current.status === 'ready'
          ? { status: 'ready', data: { ...current.data, sessions: remaining } }
          : current,
      );
      if (activeSessionId === deletedId) changeSession(remaining[0]?.id ?? '');
      if (task.snapshot?.sessionId === deletedId) {
        dispatchTask({ type: 'dismiss-stage' });
        nextRouter.replace(generateRoute(projectId, { mode }), { scroll: false });
      }
    },
    [activeSessionId, changeSession, mode, nextRouter, projectId, readyData, runtime, task.snapshot],
  );

  const renameSession = React.useCallback(
    async (id: string, title: string): Promise<boolean> => {
      if (sessionBusy) return false;
      setSessionBusy(true);
      setSessionError(false);
      try {
        const updated = await runtime.client.updateSession(id, title);
        if (!mounted.current) return false;
        setLoadState((current) =>
          current.status === 'ready'
            ? {
                status: 'ready',
                data: {
                  ...current.data,
                  sessions: current.data.sessions.map((session) =>
                    session.id === id ? updated : session,
                  ),
                },
              }
            : current,
        );
        return true;
      } catch {
        if (mounted.current) setSessionError(true);
        return false;
      } finally {
        if (mounted.current) setSessionBusy(false);
      }
    },
    [runtime, sessionBusy],
  );

  const submit = React.useCallback(async () => {
    if (!readyData || submitting || submissionInFlight.current) return;
    if (blocker) return;
    setFormError(null);
    setSubmissionError(null);
    if (!prompt.trim()) {
      setFormError('generate.validationPrompt');
      return;
    }
    if (!activeSessionId) {
      setFormError('generate.validationSession');
      return;
    }
    if (targets.length === 0) {
      setFormError('generate.validationTargets');
      return;
    }
    const parsedCount = parseGenerateCountInput(countInput, controls.maxCount);
    if (parsedCount === null) {
      setFormError('generate.validationCount');
      return;
    }
    const parsedSeed = seed.trim() === '' ? null : Number(seed);
    if (parsedSeed !== null && !Number.isInteger(parsedSeed)) {
      setFormError('generate.validationParameters');
      return;
    }

    // Text-to-image never carries the hidden cards: what is shown is what is sent.
    const annotations = imageMode ? draftAnnotations(draft) : undefined;
    const imageFields: Partial<SubmitGenerationPayload> = imageMode
      ? {
          mode: 'image-to-image',
          inputs: draftInputs(draft),
          ...(annotations ? { annotations } : {}),
          ...(roleNote ? {} : { roleNote: false }),
          // An omitted ratio follows the main image on the server.
          ...(imageAspectRatio ? { aspectRatio: imageAspectRatio } : {}),
        }
      : { aspectRatio: aspectRatio || null };
    let payload: SubmitGenerationPayload;
    try {
      payload = buildSubmitGenerationRequest(
        {
          prompt: prompt.trim(),
          targets,
          sessionId: activeSessionId,
          ...imageFields,
          quality: quality || null,
          // Only the key every selected target reads; '' sends nothing.
          providerOptions: resolutionProviderOptions(controls.resolution, resolution),
          count: parsedCount,
          seed: controls.canSetSeed ? parsedSeed : null,
          negativePrompt:
            controls.canSetNegativePrompt && negativePrompt.trim()
              ? negativePrompt.trim()
              : null,
        },
        readyData.providers,
      );
    } catch {
      setFormError('generate.validationParameters');
      return;
    }

    const sequence = ++submissionSequence.current;
    submissionInFlight.current = true;
    dispatchTask({ type: 'submit-started', sequence });
    setSubmitting(true);
    try {
      const { intent } = await resolveSubmissionIntent({
        projectId,
        sessionId: activeSessionId,
        payload,
      });
      if (!mounted.current || sequence !== submissionSequence.current) return;
      const request = {
        ...payload,
        clientRequestId: intent.clientRequestId,
      };
      const response = await runtime.client.submitGeneration(request);
      clearSubmissionIntent(intent.clientRequestId);
      if (!mounted.current || sequence !== submissionSequence.current) return;
      // Annotations were sent with this generation; the prompt and images stay.
      if (annotations) input.setAnnotations([]);
      dispatchTask({
        type: 'submit-succeeded',
        sequence,
        generationId: response.id,
        snapshot: createProvisionalGenerationView({
          id: response.id,
          projectId,
          sessionId: activeSessionId,
          prompt: payload.prompt,
          targets: payload.targets,
        }),
      });
      nextRouter.replace(generateRoute(projectId, { mode, generationId: response.id }), {
        scroll: false,
      });
    } catch (cause) {
      if (mounted.current && sequence === submissionSequence.current) {
        const presentation = pinInputImage(
          mapGenerateError(cause, 'submit', annotations?.items),
          payload.inputs,
        );
        if (presentation.inputImageId) input.markUnavailable(presentation.inputImageId);
        setSubmissionError(presentation);
      }
    } finally {
      if (sequence === submissionSequence.current) {
        submissionInFlight.current = false;
        if (mounted.current) setSubmitting(false);
      }
    }
  }, [
    activeSessionId,
    aspectRatio,
    blocker,
    draft,
    imageAspectRatio,
    imageMode,
    input,
    mode,
    roleNote,
    controls.canSetNegativePrompt,
    controls.canSetSeed,
    controls.maxCount,
    controls.resolution,
    countInput,
    negativePrompt,
    nextRouter,
    projectId,
    prompt,
    quality,
    readyData,
    resolution,
    runtime,
    seed,
    submitting,
    targets,
  ]);

  const backToCompose = React.useCallback(() => {
    dispatchTask({ type: 'dismiss-stage' });
    nextRouter.replace(generateRoute(projectId, { mode }), { scroll: false });
  }, [mode, nextRouter, projectId]);

  const receiveSnapshot = React.useCallback((snapshot: GenerationView) => {
    dispatchTask({
      type: 'snapshot-received',
      generationId: snapshot.id,
      snapshot,
    });
  }, []);

  const handleErrorAction = React.useCallback(
    (action: GenerateErrorAction) => {
      dispatchGenerateErrorAction(action, {
        'configure-providers': () =>
          nextRouter.push(workspaceRoute(projectId, 'providers')),
        'check-history': () =>
          nextRouter.push(workspaceRoute(projectId, 'history')),
        reload: () => window.location.reload(),
        'back-to-compose': backToCompose,
        wait: () => void submit(),
      });
    },
    [backToCompose, nextRouter, projectId, submit],
  );

  const handleBootstrapErrorAction = React.useCallback(
    (action: GenerateErrorAction) => {
      if (action === 'wait') {
        load();
        return;
      }
      handleErrorAction(action);
    },
    [handleErrorAction, load],
  );

  /** Resolves false when the user keeps the annotations; callers then change nothing. */
  const handleImageAction = React.useCallback(
    async ({ type, key }: InputImageAction): Promise<boolean> => {
      const current = draftRef.current;
      const oldMain = current.images.find((image) => image.key === current.mainKey);
      // Annotations live on the main image; anything that moves it away asks first.
      const dropsAnnotations =
        oldMain !== undefined &&
        current.annotations.length > 0 &&
        (type === 'remove' || type === 'unset-main'
          ? key === oldMain.key
          : (type === 'set-main' || type === 'edit') && key !== oldMain.key);
      if (
        dropsAnnotations &&
        !(await confirm({
          title: t('generate.input.dropAnnotations', {
            number: oldMain.number,
            count: current.annotations.length,
          }),
          confirmLabel: t('generate.input.dropAnnotationsConfirm'),
          cancelLabel: t('generate.input.keepAnnotations'),
          tone: 'danger',
        }))
      ) {
        return false;
      }
      setSubmissionError(null);
      switch (type) {
        case 'remove':
          input.removeImage(key);
          break;
        case 'retry':
          input.retryUpload(key);
          break;
        case 'set-main':
          input.setMain(key);
          break;
        case 'unset-main':
          input.setMain(null);
          break;
        case 'edit':
          input.setMain(key);
          input.openImageEditor({ entry: 'draft', imageKey: key, sessionId: activeSessionId });
      }
      return true;
    },
    [activeSessionId, confirm, input, t],
  );

  if (loadState.status === 'loading') {
    return (
      <div className={styles.loadingState} aria-live="polite">
        <span className={styles.loadingMark} />
        <p>{t('generate.loading')}</p>
      </div>
    );
  }

  if (loadState.status === 'error') {
    const actionLabelKey = getGenerateErrorActionLabelKey(
      loadState.error.action,
    );
    return (
      <div className={styles.errorState} role="alert">
        <strong>{t(loadState.error.messageKey)}</strong>
        {loadState.error.requestId ? (
          <small>
            {t('generate.error.requestId', {
              requestId: loadState.error.requestId,
            })}
          </small>
        ) : null}
        {actionLabelKey ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => handleBootstrapErrorAction(loadState.error.action)}
          >
            {t(actionLabelKey)}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <GenerateCompose
        projectId={projectId}
        mode={mode}
        input={{
          draft,
          rejections: input.rejections,
          blocker,
          maxImages: controls.maxImages,
          onAddFiles: input.addFiles,
          onImageAction: handleImageAction,
          onFlashEnd: input.clearFlash,
        }}
        roleNote={roleNote}
        onRoleNoteChange={setRoleNote}
        sessions={loadState.data.sessions}
        activeSessionId={activeSessionId}
        sessionBusy={sessionBusy}
        sessionError={sessionError ? t('generate.sessionError') : null}
        hasConfiguredProviders={loadState.data.providers.length > 0}
        models={models}
        selectedKeys={activeKeys}
        controls={controls}
        prompt={prompt}
        aspectRatio={imageMode ? imageAspectRatio : aspectRatio}
        quality={quality}
        resolution={resolution}
        count={count}
        countInput={countInput}
        seed={seed}
        negativePrompt={negativePrompt}
        formError={formError ? t(formError) : null}
        submissionError={liveSubmissionError}
        submitting={submitting}
        currentGenerationId={task.currentGenerationId}
        currentSnapshot={task.snapshot}
        onReceiveSnapshot={receiveSnapshot}
        onBackToCompose={backToCompose}
        onSessionChange={changeSession}
        onCreateSession={createSession}
        onRenameSession={renameSession}
        onSessionDeleted={(id) => void removeSession(id)}
        onPromptChange={(value) => {
          setPrompt(value);
          setFormError(null);
          setSubmissionError(null);
        }}
        onToggleModel={(key) => {
          const toggle = (current: ReadonlySet<string>) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
          };
          if (imageMode) input.setImageModels([...toggle(activeKeys)]);
          else setSelectedKeys(toggle);
          setFormError(null);
          setSubmissionError(null);
        }}
        onAspectRatioChange={(value) => {
          if (imageMode) setImageAspectRatio(value);
          else setAspectRatio(value);
          setSubmissionError(null);
        }}
        onQualityChange={(value) => {
          setQuality(value);
          setSubmissionError(null);
        }}
        onResolutionChange={(value) => {
          setResolution(value);
          setSubmissionError(null);
        }}
        onCountChange={(value) => {
          setCountInput(value);
          const parsed = parseGenerateCountInput(value, controls.maxCount);
          if (parsed !== null) setCount(parsed);
          setFormError(null);
          setSubmissionError(null);
        }}
        onSeedChange={(value) => {
          setSeed(value);
          setSubmissionError(null);
        }}
        onNegativePromptChange={(value) => {
          setNegativePrompt(value);
          setSubmissionError(null);
        }}
        onClear={() => {
          setPrompt('');
          setFormError(null);
          setSubmissionError(null);
        }}
        onSubmit={() => void submit()}
        onSubmissionAction={handleErrorAction}
      />
      {confirmDialog}
    </>
  );
}
