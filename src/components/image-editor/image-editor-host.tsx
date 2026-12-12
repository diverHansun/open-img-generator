'use client';

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';

import {
  generateConfigurationStorageKey,
  lastSessionStorageKey,
} from '@/components/generate/generate-state';
import { useLocale } from '@/components/i18n/locale-provider';
import {
  useInputDraft,
  type ImageEditorRequest,
} from '@/components/input-draft/input-draft-provider';
import { useWorkspaceNotices } from '@/components/shell/workspace-notices';
import { generateRoute } from '@/lib/routes';
import { getBrowserWebClientRuntime } from '@/lib/web-client';

import { editorEntryFor, editorSetupFor, resultElsewhere } from './editor-entry';
import { ImageEditor, type EditorEntry, type EditorResult, type EditorSetup } from './image-editor';

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Only a hint for Generate's session picker.
  }
}

/**
 * Mounted once per workspace: the "编辑" buttons reach the editor through the
 * draft provider. Model data is read fresh each time the editor opens.
 */
export function ImageEditorHost() {
  const client = React.useMemo(() => getBrowserWebClientRuntime().client, []);
  const { t } = useLocale();
  const { showWorkspaceNotice } = useWorkspaceNotices();
  const input = useInputDraft();
  const { projectId, setImageEditor, setImageModels } = input;
  const draftRef = React.useRef(input.draft);
  draftRef.current = input.draft;
  const [request, setRequest] = React.useState<ImageEditorRequest | null>(null);
  const [open, setOpen] = React.useState<{ entry: EditorEntry; setup: EditorSetup | null; id: number } | null>(null);
  const pathname = usePathname();
  const router = useRouter();
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The editor is not in the URL: leaving the page (e.g. browser back) closes it without asking.
  const openedOn = React.useRef(pathname);
  React.useEffect(() => {
    if (pathname !== openedOn.current) setOpen(null);
  }, [pathname]);

  React.useEffect(() => {
    setImageEditor(setRequest);
    return () => setImageEditor(null);
  }, [setImageEditor]);

  // Built after the request renders, so a "set main, then edit" click is already in the draft.
  React.useEffect(() => {
    if (!request) return;
    setRequest(null);
    const entry = editorEntryFor(request, draftRef.current);
    openedOn.current = pathname;
    if (entry) setOpen({ entry, setup: null, id: Date.now() });
    // Only a new request opens the editor; the page it opened on is read as it is now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const openId = open?.id;
  React.useEffect(() => {
    if (openId === undefined) return;
    const controller = new AbortController();
    const finish = (setup: EditorSetup) => {
      if (controller.signal.aborted) return;
      if (draftRef.current.imageModelKeys === null && setup.modelKeys.length > 0) setImageModels(setup.modelKeys);
      setOpen((current) => (current?.id === openId ? { ...current, setup } : current));
    };
    const stored = readStorage(generateConfigurationStorageKey(projectId));
    Promise.all([
      client.listProviders({ signal: controller.signal }),
      client.listModelPreferences({ signal: controller.signal }),
    ])
      .then(([providers, preferences]) =>
        finish(editorSetupFor(providers, preferences.items, stored, draftRef.current.imageModelKeys)))
      // The editor still opens; its model menu shows the empty state.
      .catch(() => finish(editorSetupFor([], [], stored, draftRef.current.imageModelKeys)));
    return () => controller.abort();
  }, [client, openId, projectId, setImageModels]);

  const close = React.useCallback(
    (result: EditorResult) => {
      const entry = open?.entry;
      setOpen(null);
      const elsewhere = entry ? resultElsewhere(entry, result, readStorage(lastSessionStorageKey(projectId))) : null;
      if (!elsewhere) return;
      void client.getSession(elsewhere.sessionId).then(
        (session) => {
          // The workspace (project) may have changed meanwhile; never notify into another one.
          if (!mounted.current) return;
          showWorkspaceNotice({
            variant: 'info',
            title: t('editor.resultInSession', { name: session.title?.trim() || t('generate.sessionUntitled') }),
            action: {
              label: t('editor.viewResult'),
              onClick: () => {
                writeStorage(lastSessionStorageKey(projectId), elsewhere.sessionId);
                router.push(generateRoute(projectId, { mode: 'image-to-image', generationId: elsewhere.generationId }));
              },
            },
          });
        },
        () => undefined,
      );
    },
    [client, open?.entry, projectId, router, showWorkspaceNotice, t],
  );

  if (!open?.setup) return null;
  return <ImageEditor key={open.id} projectId={projectId} entry={open.entry} setup={open.setup} onClose={close} />;
}
