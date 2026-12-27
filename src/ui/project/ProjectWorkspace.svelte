<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import {
    formatExactDownloadSize,
    getEngineConsentItem,
    shouldAskEngineConsent,
    type EngineConsentItem,
  } from '../../core/engines/consent';
  import type { EngineManager } from '../../core/engines/manager';
  import type {
    Diagnostic,
    EngineInstallProgress,
    LanguageAdapter,
    RunHandle,
  } from '../../core/engines/types';
  import { isTranslationKey, localeStore, t } from '../../core/i18n';
  import type { MetaStore } from '../../core/meta/store';
  import type { AppSettings, ProjectMeta } from '../../core/meta/types';
  import {
    exportFile,
    exportProjectZip,
    importFilesOrZip,
  } from '../../core/projects/archive';
  import {
    listProjectFilesRecursive,
    readProjectConfig,
    updateProjectFileCount,
  } from '../../core/projects/manager';
  import type { ProjectConfig, ProjectLang } from '../../core/projects/types';
  import { parseDiagnosticsFromText } from '../../core/runner/diagnostics';
  import { StdinHost } from '../../core/runner/stdin-channel';
  import { hasUnrecoverableRunOutput } from '../../core/navigation/history';
  import { normalizeWorkspacePath, resolveProjectPath } from '../../core/workspace/path';
  import type { Workspace } from '../../core/workspace/types';
  import type { Trace } from '../../core/trace/types';
  import AccessoryBar from '../accessory-bar/AccessoryBar.svelte';
  import ConfirmDialog from '../common/ConfirmDialog.svelte';
  import EngineConsentModal from '../common/EngineConsentModal.svelte';
  import ConsoleView, {
    type ConsoleLine,
    type NeedsEngineInfo,
  } from '../console/ConsoleView.svelte';
  import CodeEditor from '../editor/CodeEditor.svelte';
  import type { SnippetKind } from '../editor/snippets';
  import { computeKeyboardMetrics, shouldShowAccessoryBar } from '../editor/viewport';
  import FileTreeDrawer from '../files/FileTreeDrawer.svelte';
  import QuickOpenModal from '../files/QuickOpenModal.svelte';
  import type { FileTreeEntry } from '../files/tree';
  import PreviewPane, { type PreviewConsoleEntry } from '../preview/PreviewPane.svelte';
  import type { SettingsTab } from '../settings/SettingsSheet.svelte';
  import VisualizerView from '../visualizer/VisualizerView.svelte';
  import { isActiveRunState, resolveFinishedRunState, type RunState } from './run-state';

  type WorkspaceTab = 'code' | 'output' | 'preview' | 'memory' | 'ai';

  interface Props {
    workspace: Workspace;
    metaStore: MetaStore;
    adapters?: Partial<Record<ProjectLang, LanguageAdapter>>;
    engineManager?: EngineManager | null;
    project: ProjectMeta;
    settings: AppSettings;
    resolvedTheme: 'dark' | 'light';
    initialAction?: 'trace' | 'run' | null;
    onInitialActionHandled?: () => void;
    onBackHome: () => void | Promise<void>;
    onOpenSettings: (tab?: SettingsTab) => void;
    onUpdateSettings: (next: AppSettings) => void | Promise<void>;
    onProjectMetaChange?: (next: ProjectMeta) => void;
  }

  let {
    workspace,
    metaStore,
    adapters = {},
    engineManager = null,
    project,
    settings,
    resolvedTheme,
    initialAction = null,
    onInitialActionHandled,
    onBackHome,
    onOpenSettings,
    onUpdateSettings,
    onProjectMetaChange,
  }: Props = $props();

  const BINARY_EXTENSIONS = new Set([
    'png',
    'jpg',
    'jpeg',
    'gif',
    'webp',
    'ico',
    'woff',
    'woff2',
    'ttf',
    'otf',
    'wasm',
    'zip',
    'o',
    'a',
    'pdf',
  ]);
  const AUTOSAVE_DELAY_MS = 750;
  const textDecoder = new TextDecoder();

  let activeTab = $state<WorkspaceTab>('code');
  let aiVisited = $state(false);
  $effect(() => {
    if (activeTab === 'ai') {
      aiVisited = true;
    }
  });
  let drawerOpen = $state(false);
  let quickOpen = $state(false);
  let entries = $state<FileTreeEntry[]>([]);
  let projectConfig = $state<ProjectConfig | null>(null);
  let activeFile = $state<string | null>(null);
  let fileContent = $state('');
  let editorSelection = $state<{ from: number; to: number; text: string } | null>(null);
  let hasEditorSelection = $state(false);
  let isBinaryFile = $state(false);
  let binaryByteLength = $state(0);
  let saveState = $state<'saved' | 'saving' | 'dirty'>('saved');
  let errorBanner = $state<string | null>(null);
  let busy = $state(false);
  let hasNextTabstop = $state(false);
  let hardwareKeyboardDetected = $state(false);
  let editorFocused = $state(false);
  let keyboardOpen = $state(false);
  let keyboardInset = $state(0);
  let loadedProjectId = $state<string | null>(null);

  // Phase 2 runner, console, and preview state
  let consoleLines = $state<ConsoleLine[]>([]);
  let consoleDiagnostics = $state<Diagnostic[]>([]);
  let consoleStdinPanelOpen = $state(false);
  let consoleScrollTop = $state(0);
  let runState = $state<RunState>('idle');
  const running = $derived(isActiveRunState(runState));
  let runStateTimer: ReturnType<typeof setTimeout> | null = null;
  let waitingForStdin = $state(false);
  let stdinBuffer = $state('');
  let installProgress = $state<EngineInstallProgress | null>(null);
  let previewMounted = $state(false);
  let previewReloadSignal = $state(0);
  let activeTrace = $state<Trace | null>(null);
  let visualizerActivePane = $state<'code' | 'memory'>('code');
  let visualizerStepIndex = $state(0);
  let tracing = $state(false);
  let traceError = $state<string | null>(null);
  let traceInstallProgress = $state<EngineInstallProgress | null>(null);
  let needsEngineState = $state<NeedsEngineInfo | null>(null);
  let consentOpen = $state(false);
  let consentItems = $state<EngineConsentItem[]>([]);
  let consentResolve: ((result: { approved: boolean; dontAskAgain: boolean }) => void) | null =
    null;
  let leaveConfirmOpen = $state(false);
  let leaveConfirmResolve: ((confirmed: boolean) => void) | null = null;

  let editorRef = $state<CodeEditor | null>(null);
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let dirtyFilePath: string | null = null;
  let dirtyText: string | null = null;

  let nextConsoleLineId = 1;
  let partialLineIds: { stdout: number | null; stderr: number | null } = {
    stdout: null,
    stderr: null,
  };
  let activeRunHandle: RunHandle | null = null;
  let activeStdinHost: StdinHost | null = null;
  let runSeq = 0;

  const accessoryVisible = $derived(
    shouldShowAccessoryBar({
      mode: settings.accessoryBarMode,
      activeTab,
      hasTextFile: activeFile !== null && !isBinaryFile,
      overlayOpen: drawerOpen || quickOpen || consentOpen,
      editorFocused,
      keyboardOpen,
      hardwareKeyboardDetected,
    }),
  );

  const headerCollapsed = $derived(
    activeTab === 'code' && editorFocused && keyboardOpen,
  );

  const selectionStripVisible = $derived(
    activeTab === 'code' &&
      activeFile !== null &&
      !isBinaryFile &&
      !drawerOpen &&
      !quickOpen &&
      !consentOpen &&
      hasEditorSelection,
  );

  let wasKeyboardOpen = false;
  $effect(() => {
    const isNowOpen = keyboardOpen;
    if (isNowOpen && !wasKeyboardOpen && editorFocused && activeTab === 'code') {
      window.requestAnimationFrame(() => {
        editorRef?.scrollCaretIntoView();
      });
    }
    wasKeyboardOpen = isNowOpen;
  });

  $effect(() => {
    if (project.lang !== 'web' && activeTab === 'preview') {
      activeTab = 'code';
    }
  });

  function isLikelyBinary(relPath: string, bytes: Uint8Array): boolean {
    const ext = relPath.split('.').pop()?.toLowerCase() ?? '';
    if (BINARY_EXTENSIONS.has(ext)) {
      return true;
    }
    const checkLen = Math.min(bytes.length, 4096);
    for (let i = 0; i < checkLen; i++) {
      if (bytes[i] === 0) {
        return true;
      }
    }
    return false;
  }

  function clearSaveTimer(): void {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  }

  function appendConsoleLine(
    stream: 'stdout' | 'stderr' | 'info',
    text: string,
    diagnostic?: Diagnostic,
  ): void {
    const parsedDiag =
      diagnostic ??
      (stream === 'stderr' ? parseDiagnosticsFromText(text)[0] : undefined);
    consoleLines = [
      ...consoleLines,
      {
        id: nextConsoleLineId++,
        stream,
        text,
        ...(parsedDiag ? { diagnostic: parsedDiag } : {}),
      },
    ];
  }

  function appendStreamChunk(stream: 'stdout' | 'stderr', rawChunk: string): void {
    if (!rawChunk) return;
    const normalized = rawChunk.replace(/\r\n/g, '\n');
    const parts = normalized.split('\n');

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] ?? '';
      const isLast = i === parts.length - 1;
      const openId = partialLineIds[stream];

      if (openId !== null) {
        const nextLines = [...consoleLines];
        const idx = nextLines.findIndex((item) => item.id === openId);
        if (idx !== -1) {
          const prev = nextLines[idx]!;
          const mergedText = prev.text + part;
          const diag =
            stream === 'stderr'
              ? parseDiagnosticsFromText(mergedText)[0]
              : undefined;
          nextLines[idx] = {
            ...prev,
            text: mergedText,
            ...(diag ? { diagnostic: diag } : {}),
          };
          consoleLines = nextLines;
        }
        if (!isLast) {
          partialLineIds[stream] = null;
        }
      } else {
        if (isLast && part.length === 0) {
          continue;
        }
        const diag =
          stream === 'stderr' ? parseDiagnosticsFromText(part)[0] : undefined;
        const id = nextConsoleLineId++;
        consoleLines = [
          ...consoleLines,
          {
            id,
            stream,
            text: part,
            ...(diag ? { diagnostic: diag } : {}),
          },
        ];
        if (isLast) {
          partialLineIds[stream] = id;
        }
      }
    }
  }

  function resetConsoleOutput(): void {
    consoleLines = [];
    consoleDiagnostics = [];
    partialLineIds = { stdout: null, stderr: null };
  }

  function recordDiagnostic(diag: Diagnostic): void {
    const exists = consoleDiagnostics.some(
      (d) =>
        d.file === diag.file &&
        d.line === diag.line &&
        d.column === diag.column &&
        d.message === diag.message,
    );
    if (!exists) {
      consoleDiagnostics = [...consoleDiagnostics, diag];
    }
  }

  async function flushPendingSave(): Promise<void> {
    clearSaveTimer();
    if (!dirtyFilePath) {
      return;
    }

    const targetRelPath = dirtyFilePath;
    const isActiveBuffer = targetRelPath === activeFile && !isBinaryFile;
    const contentToSave =
      dirtyText !== null
        ? dirtyText
        : isActiveBuffer && editorRef
          ? editorRef.getValue()
          : fileContent;
    dirtyFilePath = null;
    dirtyText = null;
    saveState = 'saving';

    try {
      const fullPath = resolveProjectPath(project.id, targetRelPath);
      await workspace.write(fullPath, contentToSave);
      if (isActiveBuffer) {
        fileContent = contentToSave;
      }

      const contentByteLen = new TextEncoder().encode(contentToSave).length;
      if (entries.some((entry) => entry.path === targetRelPath)) {
        entries = entries.map((entry) =>
          entry.path === targetRelPath ? { ...entry, size: contentByteLen } : entry,
        );
      }

      const updated: ProjectMeta = {
        ...project,
        openFile: activeFile ?? targetRelPath,
        updatedAt: Date.now(),
        fileCount: entries.filter((item) => item.kind === 'file').length,
      };
      await metaStore.putProject(updated);
      onProjectMetaChange?.(updated);
      saveState = 'saved';
    } catch (err) {
      dirtyFilePath = targetRelPath;
      dirtyText = contentToSave;
      saveState = 'dirty';
      errorBanner = err instanceof Error ? err.message : String(err);
    }
  }

  async function refreshEntriesOnly(): Promise<FileTreeEntry[]> {
    const listed = await listProjectFilesRecursive(workspace, project.id, {
      includeConfig: true,
    });
    const nextEntries: FileTreeEntry[] = listed.map((item) => ({
      path: item.path,
      kind: item.kind,
      size: item.size,
    }));
    entries = nextEntries;
    return nextEntries;
  }

  async function persistOpenFile(relPath: string | undefined): Promise<void> {
    const nextMeta: ProjectMeta = {
      ...project,
      openFile: relPath,
    };
    await metaStore.putProject(nextMeta);
    onProjectMetaChange?.(nextMeta);
  }

  async function openFile(relPath: string): Promise<void> {
    if (activeFile === relPath && dirtyFilePath !== relPath) {
      drawerOpen = false;
      activeTab = 'code';
      return;
    }

    await flushPendingSave();
    errorBanner = null;

    try {
      const bytes = await workspace.read(resolveProjectPath(project.id, relPath));
      const binary = isLikelyBinary(relPath, bytes);
      activeFile = relPath;
      isBinaryFile = binary;
      binaryByteLength = bytes.length;
      fileContent = binary
        ? '\0'.repeat(Math.min(bytes.length, 16))
        : textDecoder.decode(bytes);
      saveState = 'saved';
      drawerOpen = false;
      activeTab = 'code';
      await persistOpenFile(relPath);
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    }
  }

  function finishConsentDialog(approved: boolean, dontAskAgain: boolean): void {
    consentOpen = false;
    const resolve = consentResolve;
    consentResolve = null;
    resolve?.({ approved, dontAskAgain });
  }

  async function ensureEngineDownloadConsent(
    adapter: LanguageAdapter,
  ): Promise<boolean> {
    if (!shouldAskEngineConsent(adapter.id, settings)) {
      needsEngineState = null;
      return true;
    }

    const estimatedBytes =
      getEngineConsentItem(adapter.id)?.estimatedBytes ?? (await adapter.size());
    const item: EngineConsentItem = getEngineConsentItem(adapter.id) ?? {
      id: adapter.id,
      displayNameKey: adapter.displayNameKey,
      version: adapter.version(),
      estimatedBytes,
      heavy: Boolean(adapter.heavy),
    };

    consentItems = [item];
    consentOpen = true;
    const decision = await new Promise<{ approved: boolean; dontAskAgain: boolean }>(
      (resolve) => {
        consentResolve = resolve;
      },
    );

    if (!decision.approved) {
      const engineName = isTranslationKey(adapter.displayNameKey)
        ? $t(adapter.displayNameKey)
        : adapter.id;
      needsEngineState = {
        engineId: adapter.id,
        engineName,
        estimatedBytes,
      };
      return false;
    }

    needsEngineState = null;
    if (decision.dontAskAgain) {
      await onUpdateSettings({
        ...settings,
        engineConsentSkip: {
          ...settings.engineConsentSkip,
          [adapter.id]: true,
        },
      });
    }
    return true;
  }

  function clearRunStateTimer(): void {
    if (runStateTimer !== null) {
      clearTimeout(runStateTimer);
      runStateTimer = null;
    }
  }

  function flashFinishedRunState(next: RunState): void {
    clearRunStateTimer();
    runState = next;
    if (next === 'done' || next === 'failed') {
      runStateTimer = setTimeout(() => {
        runStateTimer = null;
        if (runState === next) {
          runState = 'idle';
        }
      }, 1800);
    }
  }

  function stopActiveRun(): void {
    runSeq += 1;
    clearRunStateTimer();
    finishConsentDialog(false, false);
    if (activeStdinHost) {
      activeStdinHost.abort();
      activeStdinHost = null;
    }
    if (activeRunHandle) {
      activeRunHandle.stop();
      activeRunHandle = null;
    }
    installProgress = null;
    waitingForStdin = false;
    runState = 'idle';
  }

  async function loadProjectState(): Promise<void> {
    stopActiveRun();
    clearSaveTimer();
    dirtyFilePath = null;
    dirtyText = null;
    activeTrace = null;
    visualizerActivePane = 'code';
    visualizerStepIndex = 0;
    consoleStdinPanelOpen = false;
    consoleScrollTop = 0;
    traceError = null;
    traceInstallProgress = null;
    needsEngineState = null;
    tracing = false;
    errorBanner = null;
    resetConsoleOutput();
    previewMounted = false;
    busy = true;

    try {
      try {
        projectConfig = await readProjectConfig(workspace, project.id);
      } catch {
        projectConfig = null;
      }

      stdinBuffer = projectConfig?.stdinPresets?.[0] ?? '';

      const listed = await refreshEntriesOnly();
      const fileEntries = listed.filter((item) => item.kind === 'file');

      const preferred = [
        project.openFile,
        projectConfig?.entry,
        fileEntries.find((item) => item.path !== 'project.json')?.path,
        fileEntries[0]?.path,
      ].find((candidate): candidate is string =>
        Boolean(candidate && fileEntries.some((item) => item.path === candidate)),
      );

      if (preferred) {
        const bytes = await workspace.read(resolveProjectPath(project.id, preferred));
        const binary = isLikelyBinary(preferred, bytes);
        activeFile = preferred;
        isBinaryFile = binary;
        binaryByteLength = bytes.length;
        fileContent = binary
          ? '\0'.repeat(Math.min(bytes.length, 16))
          : textDecoder.decode(bytes);
      } else {
        activeFile = null;
        isBinaryFile = false;
        binaryByteLength = 0;
        fileContent = '';
      }
      saveState = 'saved';
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  $effect(() => {
    const id = project.id;
    if (id !== loadedProjectId) {
      loadedProjectId = id;
      const pending = initialAction;
      if (pending) {
        onInitialActionHandled?.();
      }
      void loadProjectState().then(async () => {
        if (pending === 'trace') {
          activeTab = 'memory';
          await tick();
          void handleStartTrace();
        } else if (pending === 'run') {
          await tick();
          void handleRun();
        }
      });
    }
  });

  $effect(() => {
    if (activeTab === 'preview' || project.lang === 'web') {
      previewMounted = true;
    }
  });

  function handleEditorDirty(): void {
    if (!activeFile || isBinaryFile) return;
    dirtyFilePath = activeFile;
    dirtyText = null;
    if (saveState !== 'saving') {
      saveState = 'saving';
    }

    clearSaveTimer();
    saveTimer = setTimeout(() => {
      void flushPendingSave();
    }, AUTOSAVE_DELAY_MS);
  }

  function handleApplyAiCode(nextValue: string): void {
    if (!activeFile || isBinaryFile) return;
    fileContent = nextValue;
    dirtyFilePath = activeFile;
    dirtyText = nextValue;
    saveState = 'saving';
    void flushPendingSave();
  }

  async function handleSaveNow(): Promise<void> {
    await flushPendingSave();
  }

  async function switchTab(next: WorkspaceTab): Promise<void> {
    if (activeTab === next) return;
    if (activeTab === 'code') {
      await flushPendingSave();
    }
    if (next === 'ai') {
      if (editorRef) {
        fileContent = editorRef.getValue();
        editorSelection = editorRef.getSelectionInfo();
      } else {
        editorSelection = null;
      }
    }
    if (next === 'preview') {
      previewMounted = true;
    }
    activeTab = next;
  }

  export function needsLeaveConfirmation(): boolean {
    return hasUnrecoverableRunOutput(running, consoleLines);
  }

  function finishLeaveConfirm(confirmed: boolean): void {
    leaveConfirmOpen = false;
    const resolve = leaveConfirmResolve;
    leaveConfirmResolve = null;
    resolve?.(confirmed);
  }

  export async function requestLeave(): Promise<boolean> {
    if (needsLeaveConfirmation()) {
      leaveConfirmOpen = true;
      const confirmed = await new Promise<boolean>((resolve) => {
        leaveConfirmResolve = resolve;
      });
      if (!confirmed) {
        return false;
      }
    }
    stopActiveRun();
    await flushPendingSave();
    return true;
  }

  async function handleBack(): Promise<void> {
    const ok = await requestLeave();
    if (!ok) return;
    await onBackHome();
  }

  async function handleRun(): Promise<void> {
    if (running) {
      stopActiveRun();
      return;
    }

    await flushPendingSave();
    errorBanner = null;
    resetConsoleOutput();

    try {
      projectConfig = await readProjectConfig(workspace, project.id);
    } catch {
      // Keep existing config fallback.
    }

    const effectiveConfig: ProjectConfig = projectConfig ?? {
      name: project.name,
      lang: project.lang,
      entry: activeFile ?? 'index.html',
    };

    if (project.lang === 'web') {
      previewMounted = true;
      activeTab = 'preview';
      previewReloadSignal += 1;
    } else {
      activeTab = 'output';
    }

    const adapter = adapters[project.lang];
    if (!adapter) {
      appendConsoleLine('info', $t('workspace.placeholderOutput'));
      return;
    }

    const currentRun = ++runSeq;
    clearRunStateTimer();
    waitingForStdin = false;
    needsEngineState = null;

    try {
      if (!(await adapter.isInstalled())) {
        const approved = await ensureEngineDownloadConsent(adapter);
        if (!approved || currentRun !== runSeq) {
          runState = 'idle';
          const missing = needsEngineState as NeedsEngineInfo | null;
          if (!approved && missing) {
            appendConsoleLine(
              'info',
              $t('consent.needsEngineDesc', {
                name: missing.engineName,
                size: formatExactDownloadSize(
                  missing.estimatedBytes,
                  $localeStore,
                ),
              }),
            );
          }
          return;
        }
      }

      runState = 'loading';
      await engineManager?.prepareAdapterForRun(adapter.id);
      if (currentRun !== runSeq) {
        return;
      }

      if (!(await adapter.isInstalled())) {
        const onProgress = (progress: EngineInstallProgress) => {
          if (currentRun === runSeq) {
            installProgress = progress;
          }
        };
        if (engineManager) {
          await engineManager.installEngine(adapter.id, onProgress);
        } else {
          await adapter.install(onProgress);
        }
      }
      if (currentRun !== runSeq) {
        return;
      }
      installProgress = null;
      runState = 'running';

      let stdinChannel: StdinHost | undefined;
      if (typeof SharedArrayBuffer !== 'undefined') {
        stdinChannel = new StdinHost();
        if (stdinBuffer.length > 0) {
          stdinChannel.pushText(stdinBuffer);
        }
        activeStdinHost = stdinChannel;
      }

      const handle = adapter.run(
        {
          ...effectiveConfig,
          id: project.id,
          config: effectiveConfig,
        },
        workspace,
        {
          onStdout(chunk) {
            if (currentRun !== runSeq) return;
            appendStreamChunk('stdout', chunk);
          },
          onStderr(chunk) {
            if (currentRun !== runSeq) return;
            appendStreamChunk('stderr', chunk);
          },
          onDiagnostic(diag) {
            if (currentRun !== runSeq) return;
            recordDiagnostic(diag);
          },
          onWaitingForStdin(waiting) {
            if (currentRun !== runSeq) return;
            waitingForStdin = waiting;
          },
          ...(stdinBuffer.length > 0 ? { initialStdin: stdinBuffer } : {}),
          ...(stdinChannel ? { stdinChannel } : {}),
        },
      );

      activeRunHandle = handle;
      const outcome = await handle.result;

      if (currentRun !== runSeq) {
        return;
      }

      activeRunHandle = null;
      activeStdinHost = null;
      waitingForStdin = false;
      flashFinishedRunState(resolveFinishedRunState(outcome));
      partialLineIds = { stdout: null, stderr: null };

      if (project.lang !== 'web' || outcome.exitCode !== 0 || outcome.stopped) {
        appendConsoleLine(
          'info',
          outcome.stopped
            ? $t('console.stopped')
            : $t('console.exitCode', { code: outcome.exitCode }),
        );
      }

      await refreshEntriesOnly();
    } catch (err) {
      if (currentRun !== runSeq) {
        return;
      }
      installProgress = null;
      activeRunHandle = null;
      activeStdinHost = null;
      waitingForStdin = false;
      flashFinishedRunState(resolveFinishedRunState({ error: true }));
      const msg = err instanceof Error ? err.message : String(err);
      appendConsoleLine('stderr', msg);
    }
  }

  function handleStop(): void {
    if (!running) return;
    stopActiveRun();
    appendConsoleLine('info', $t('console.stopped'));
  }

  async function handleStartTrace(): Promise<void> {
    if (tracing) return;
    stopActiveRun();
    await flushPendingSave();

    try {
      projectConfig = await readProjectConfig(workspace, project.id);
    } catch {
      // Keep existing config fallback.
    }

    const effectiveConfig: ProjectConfig = projectConfig ?? {
      name: project.name,
      lang: project.lang,
      entry: activeFile ?? 'main.py',
    };

    const adapter = adapters[project.lang];
    if (!adapter?.trace) {
      traceError = $t('visualizer.unsupportedDesc');
      return;
    }

    tracing = true;
    activeTrace = null;
    traceError = null;
    traceInstallProgress = null;
    needsEngineState = null;

    try {
      if (!(await adapter.isInstalled())) {
        const approved = await ensureEngineDownloadConsent(adapter);
        if (!approved) {
          return;
        }
      }

      await engineManager?.prepareAdapterForRun(adapter.id);
      if (!(await adapter.isInstalled())) {
        const onProgress = (progress: EngineInstallProgress) => {
          traceInstallProgress = progress;
        };
        if (engineManager) {
          await engineManager.installEngine(adapter.id, onProgress);
        } else {
          await adapter.install(onProgress);
        }
      }
      traceInstallProgress = null;

      let capturedStderr = '';
      const result = await adapter.trace(
        {
          ...effectiveConfig,
          id: project.id,
          config: effectiveConfig,
        },
        workspace,
        {
          onStdout() {
            // Cumulative stdout is stored inside each trace step.
          },
          onStderr(chunk) {
            capturedStderr += chunk;
          },
          ...(stdinBuffer.length > 0 ? { initialStdin: stdinBuffer } : {}),
        },
        {
          maxSteps: settings.traceMaxSteps,
        },
      );

      activeTrace = result;
      if (result.error && result.steps.length === 0) {
        traceError = result.error;
      } else if (capturedStderr && result.steps.length === 0 && !result.error) {
        traceError = capturedStderr.trim();
      }
      await refreshEntriesOnly();
    } catch (err) {
      traceError = err instanceof Error ? err.message : String(err);
    } finally {
      traceInstallProgress = null;
      tracing = false;
    }
  }

  function handlePreviewConsole(entry: PreviewConsoleEntry): void {
    const stream =
      entry.level === 'error' || entry.level === 'warn' ? 'stderr' : 'stdout';
    let diag: Diagnostic | undefined;
    if (entry.file && entry.line) {
      diag = {
        file: entry.file,
        line: entry.line,
        severity: entry.level === 'error' ? 'error' : 'warning',
        message: entry.text,
      };
      if (entry.level === 'error') {
        recordDiagnostic(diag);
      }
    }
    appendConsoleLine(
      stream,
      `${$t('preview.consoleForwarded')} ${entry.text}`,
      diag,
    );
  }

  async function handleSelectDiagnostic(diag: Diagnostic): Promise<void> {
    let cleanFile = diag.file.trim().replace(/^\/+/, '');
    if (cleanFile.startsWith('project/')) {
      cleanFile = cleanFile.slice('project/'.length);
    }
    if (!cleanFile) return;

    try {
      const normalized = normalizeWorkspacePath(cleanFile);
      const exists = entries.some(
        (entry) => entry.kind === 'file' && entry.path === normalized,
      );
      if (exists) {
        await openFile(normalized);
        await tick();
        editorRef?.jumpToLine(diag.line, diag.column);
      }
    } catch {
      // Ignore unresolvable external paths.
    }
  }

  function handleSubmitStdinLine(line: string): void {
    appendConsoleLine('info', `> ${line}`);
    if (activeStdinHost) {
      activeStdinHost.pushLine(line);
    } else {
      stdinBuffer = stdinBuffer ? `${stdinBuffer}\n${line}` : line;
    }
  }

  function handleSendEof(): void {
    if (activeStdinHost) {
      activeStdinHost.sendEof();
    }
  }

  async function handleCreateFile(relPath: string): Promise<void> {
    busy = true;
    errorBanner = null;
    try {
      await flushPendingSave();
      const target = resolveProjectPath(project.id, relPath);
      if (!(await workspace.exists(target))) {
        await workspace.write(target, '');
      }
      await refreshEntriesOnly();
      await updateProjectFileCount(workspace, metaStore, project.id);
      await openFile(relPath);
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleCreateFolder(relPath: string): Promise<void> {
    busy = true;
    errorBanner = null;
    try {
      await workspace.mkdir(resolveProjectPath(project.id, relPath));
      await refreshEntriesOnly();
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleRenameOrMove(
    oldPath: string,
    newPath: string,
  ): Promise<void> {
    busy = true;
    errorBanner = null;
    try {
      await flushPendingSave();
      await workspace.move(
        resolveProjectPath(project.id, oldPath),
        resolveProjectPath(project.id, newPath),
      );
      await refreshEntriesOnly();
      await updateProjectFileCount(workspace, metaStore, project.id);

      if (activeFile === oldPath) {
        activeFile = newPath;
        await persistOpenFile(newPath);
      } else if (activeFile && activeFile.startsWith(`${oldPath}/`)) {
        const nextActive = `${newPath}${activeFile.slice(oldPath.length)}`;
        activeFile = nextActive;
        await persistOpenFile(nextActive);
      }
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleDeleteEntry(
    relPath: string,
    kind: 'file' | 'dir',
  ): Promise<void> {
    busy = true;
    errorBanner = null;
    try {
      await flushPendingSave();
      await workspace.remove(resolveProjectPath(project.id, relPath), {
        recursive: kind === 'dir',
      });
      const nextEntries = await refreshEntriesOnly();
      await updateProjectFileCount(workspace, metaStore, project.id);

      const wasActiveDeleted =
        activeFile === relPath ||
        (kind === 'dir' && activeFile?.startsWith(`${relPath}/`));

      if (wasActiveDeleted) {
        const fallback = nextEntries.find((item) => item.kind === 'file');
        if (fallback) {
          await openFile(fallback.path);
        } else {
          activeFile = null;
          fileContent = '';
          isBinaryFile = false;
          await persistOpenFile(undefined);
        }
      }
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleImportIntoProject(files: FileList): Promise<void> {
    busy = true;
    errorBanner = null;
    try {
      await flushPendingSave();
      await importFilesOrZip(workspace, project.id, Array.from(files));
      const nextEntries = await refreshEntriesOnly();
      await updateProjectFileCount(workspace, metaStore, project.id);
      if (!activeFile) {
        const first = nextEntries.find((item) => item.kind === 'file');
        if (first) {
          await openFile(first.path);
        }
      }
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleExportSingleFile(relPath: string): Promise<void> {
    try {
      await flushPendingSave();
      await exportFile(workspace, project.id, relPath);
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleExportProjectArchive(): Promise<void> {
    try {
      await flushPendingSave();
      await exportProjectZip(workspace, project.id, project.name);
    } catch (err) {
      errorBanner = err instanceof Error ? err.message : String(err);
    }
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    const isMod = event.metaKey || event.ctrlKey;
    if (isMod && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      quickOpen = true;
    } else if (isMod && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void handleSaveNow();
    } else if (isMod && event.key.toLowerCase() === 'r') {
      event.preventDefault();
      void handleRun();
    }
  }

  onMount(() => {
    let vvRaf = 0;
    const syncViewportMetrics = () => {
      vvRaf = 0;
      if (typeof window === 'undefined' || !window.visualViewport) {
        keyboardOpen = false;
        keyboardInset = 0;
        return;
      }
      const vv = window.visualViewport;
      const next = computeKeyboardMetrics(window.innerHeight, vv.height, vv.offsetTop);
      keyboardOpen = next.keyboardOpen;
      keyboardInset = next.keyboardInset;
    };
    const scheduleViewportSync = () => {
      if (vvRaf) return;
      vvRaf = window.requestAnimationFrame(syncViewportMetrics);
    };
    const onVvScroll = () => {
      if (!keyboardOpen) return;
      scheduleViewportSync();
    };

    syncViewportMetrics();
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    vv?.addEventListener('resize', scheduleViewportSync, { passive: true });
    vv?.addEventListener('scroll', onVvScroll, { passive: true });

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave();
      }
    };
    const onPageHide = () => {
      void flushPendingSave();
    };
    document.addEventListener('visibilitychange', onVisibility, { passive: true });
    window.addEventListener('pagehide', onPageHide, { passive: true });
    return () => {
      if (vvRaf) {
        window.cancelAnimationFrame(vvRaf);
      }
      vv?.removeEventListener('resize', scheduleViewportSync);
      vv?.removeEventListener('scroll', onVvScroll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  });

  onDestroy(() => {
    finishLeaveConfirm(false);
    stopActiveRun();
    void flushPendingSave();
  });

  function formatBinaryNotice(bytes: number): string {
    return $t('editor.binaryNotice', { size: bytes });
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div
  class="workspace-shell"
  data-testid="project-workspace"
  data-keyboard-open={String(keyboardOpen)}
>
  <header class="ws-topbar safe-top safe-x" class:is-collapsed={headerCollapsed}>
    <div class="ws-topbar-left">
      <button
        type="button"
        class="icon-btn touch-target"
        aria-label={$t('common.back')}
        title={$t('common.back')}
        data-testid="back-home-btn"
        onclick={handleBack}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>

      <button
        type="button"
        class="icon-btn touch-target"
        aria-label={$t('workspace.openFiles')}
        title={$t('workspace.openFiles')}
        data-testid="toggle-files-btn"
        onclick={() => {
          drawerOpen = !drawerOpen;
        }}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path
            d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"
          />
        </svg>
      </button>

      <button
        type="button"
        class="file-pill touch-target"
        title={$t('workspace.quickOpen')}
        data-testid="quick-open-btn"
        onclick={() => {
          quickOpen = true;
        }}
      >
        <span class="file-pill-project">{project.name}</span>
        {#if activeFile}
          <span class="file-pill-name mono" data-testid="active-file-label">
            {activeFile}
          </span>
        {/if}
      </button>
    </div>

    <div class="ws-topbar-right">
      <span
        class="save-pill"
        class:is-saving={saveState !== 'saved'}
        data-testid="save-status"
      >
        {saveState === 'saved' ? $t('workspace.saved') : $t('workspace.saving')}
      </span>

      {#if activeTab === 'code' && activeFile && !isBinaryFile}
        <button
          type="button"
          class="icon-btn touch-target"
          aria-label={$t('common.search')}
          title={$t('common.search')}
          data-testid="editor-search-btn"
          onclick={() => editorRef?.openSearch()}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.9"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </button>
      {/if}

      <button
        type="button"
        class="icon-btn touch-target"
        aria-label={$t('home.settings')}
        title={$t('home.settings')}
        data-testid="workspace-settings-btn"
        onclick={() => onOpenSettings('general')}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3" />
          <path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.78 1 1.41 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
          />
        </svg>
      </button>
    </div>
  </header>

  {#if errorBanner}
    <div class="ws-error-banner safe-x" role="alert" data-testid="workspace-error-banner">
      <span>{errorBanner}</span>
      <button
        type="button"
        class="banner-close"
        aria-label={$t('common.close')}
        onclick={() => {
          errorBanner = null;
        }}
      >
        ×
      </button>
    </div>
  {/if}

  <main
    class="ws-stage"
    style:padding-bottom={keyboardOpen && activeTab === 'code'
      ? `${keyboardInset + (accessoryVisible ? 54 : 0) + (selectionStripVisible ? 50 : 0)}px`
      : undefined}
  >
    <div class="stage-pane" class:is-hidden={activeTab !== 'code'}>
      {#if activeFile}
        {#if isBinaryFile}
          <div class="stage-empty" data-testid="binary-file-notice">
            <p>{formatBinaryNotice(binaryByteLength)}</p>
            <button
              type="button"
              class="secondary-action"
              onclick={() => handleExportSingleFile(activeFile!)}
            >
              {$t('files.exportFile')}
            </button>
          </div>
        {:else}
          <CodeEditor
            bind:this={editorRef}
            value={fileContent}
            filePath={activeFile}
            fontSize={settings.fontSize}
            theme={resolvedTheme}
            isBinary={isBinaryFile}
            onDirty={handleEditorDirty}
            onSave={handleSaveNow}
            onRun={handleRun}
            onQuickOpen={() => {
              quickOpen = true;
            }}
            onFontSizeChange={(nextSize) =>
              void onUpdateSettings({ ...settings, fontSize: nextSize })
            }
            onSnippetActiveChange={(active) => {
              hasNextTabstop = active;
            }}
            onHardwareKeyboardDetected={(detected) => {
              hardwareKeyboardDetected = detected;
            }}
            onHasSelectionChange={(hasSel) => {
              hasEditorSelection = hasSel;
            }}
            onFocusChange={(focused) => {
              editorFocused = focused;
            }}
          />
        {/if}
      {:else}
        <div class="stage-empty" data-testid="no-file-open">
          <p>{$t('workspace.noFileOpen')}</p>
          <button
            type="button"
            class="secondary-action"
            onclick={() => {
              drawerOpen = true;
            }}
          >
            {$t('workspace.openFiles')}
          </button>
        </div>
      {/if}
    </div>

    {#if activeTab === 'output'}
      <div class="stage-pane" data-testid="tab-panel-output">
        <ConsoleView
          lines={consoleLines}
          diagnostics={consoleDiagnostics}
          {running}
          {waitingForStdin}
          {stdinBuffer}
          stdinPresets={projectConfig?.stdinPresets ?? []}
          {installProgress}
          needsEngine={needsEngineState}
          stdinPanelOpen={consoleStdinPanelOpen}
          initialScrollTop={consoleScrollTop}
          onChangeStdinPanelOpen={(open) => {
            consoleStdinPanelOpen = open;
          }}
          onScrollTopChange={(top) => {
            consoleScrollTop = top;
          }}
          onRetryEngineDownload={handleRun}
          onClear={resetConsoleOutput}
          onStop={handleStop}
          onSelectDiagnostic={handleSelectDiagnostic}
          onChangeStdinBuffer={(next) => {
            stdinBuffer = next;
          }}
          onSubmitStdinLine={handleSubmitStdinLine}
          onSendEof={handleSendEof}
        />
      </div>
    {/if}

    {#if previewMounted}
      <div
        class="stage-pane"
        class:is-hidden={activeTab !== 'preview'}
        data-testid="tab-panel-preview"
      >
        <PreviewPane
          {workspace}
          projectId={project.id}
          entryPath={project.lang === 'web' ? projectConfig?.entry || 'index.html' : 'index.html'}
          reloadSignal={previewReloadSignal}
          active={activeTab === 'preview'}
          onConsoleMessage={handlePreviewConsole}
        />
      </div>
    {/if}

    {#if activeTab === 'memory'}
      <div class="stage-pane" data-testid="tab-panel-memory">
        <VisualizerView
          lang={project.lang}
          trace={activeTrace}
          {tracing}
          installProgress={traceInstallProgress}
          needsEngine={needsEngineState}
          engineName={$t(adapters[project.lang]?.displayNameKey ?? 'engine.python.name')}
          error={traceError}
          activePane={visualizerActivePane}
          currentIndex={visualizerStepIndex}
          onChangePane={(pane) => {
            visualizerActivePane = pane;
          }}
          onChangeIndex={(idx) => {
            visualizerStepIndex = idx;
          }}
          onStartTrace={handleStartTrace}
          onRetryEngineDownload={handleStartTrace}
        />
      </div>
    {/if}

    {#if aiVisited}
      <div
        class="stage-pane"
        class:is-hidden={activeTab !== 'ai'}
        data-testid="tab-panel-ai"
      >
        {#await import('../ai/AiPanel.svelte')}
          <div class="stage-empty">{$t('common.loading')}</div>
        {:then mod}
          {@const AiPanel = mod.default}
          <AiPanel
            {settings}
            active={activeTab === 'ai'}
            filePath={activeFile}
            lang={project.lang}
            {fileContent}
            selection={editorSelection}
            onApplyCode={(nextDoc) => {
              handleApplyAiCode(nextDoc);
            }}
            onOpenSettings={() => onOpenSettings('ai')}
          />
        {/await}
      </div>
    {/if}
  </main>

  <AccessoryBar
    lang={project.lang}
    visible={accessoryVisible}
    selectionVisible={selectionStripVisible}
    {hasNextTabstop}
    {keyboardOpen}
    {keyboardInset}
    onInsertSymbol={(text) => editorRef?.insertText(text)}
    onMoveCursor={(dir) => editorRef?.moveCursor(dir)}
    onUndo={() => editorRef?.undoAction()}
    onRedo={() => editorRef?.redoAction()}
    onTriggerSnippet={(kind: SnippetKind) => editorRef?.insertSnippetKind(kind)}
    onNextTabstop={() => editorRef?.nextSnippetTabstop()}
    onDismissKeyboard={() => editorRef?.blur()}
    onIndent={() => editorRef?.indentSelection()}
    onOutdent={() => editorRef?.outdentSelection()}
    onToggleComment={() => editorRef?.toggleCommentSelection()}
    onDuplicateLine={() => editorRef?.duplicateLineAction()}
    onMoveLineUp={() => editorRef?.moveLineUpAction()}
    onMoveLineDown={() => editorRef?.moveLineDownAction()}
  />

  <nav
    class="ws-bottom-bar safe-bottom safe-x"
    class:is-keyboard-hidden={headerCollapsed}
    aria-label={project.name}
  >
    <div class="bottom-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="bottom-tab touch-target"
        class:is-active={activeTab === 'code'}
        aria-selected={activeTab === 'code'}
        data-testid="tab-code"
        onclick={() => void switchTab('code')}
      >
        {$t('workspace.tabs.code')}
      </button>
      <button
        type="button"
        role="tab"
        class="bottom-tab touch-target"
        class:is-active={activeTab === 'output'}
        aria-selected={activeTab === 'output'}
        data-testid="tab-output"
        onclick={() => void switchTab('output')}
      >
        {$t('workspace.tabs.output')}
      </button>
      {#if project.lang === 'web'}
        <button
          type="button"
          role="tab"
          class="bottom-tab touch-target"
          class:is-active={activeTab === 'preview'}
          aria-selected={activeTab === 'preview'}
          data-testid="tab-preview"
          onclick={() => void switchTab('preview')}
        >
          {$t('workspace.tabs.preview')}
        </button>
      {/if}
      <button
        type="button"
        role="tab"
        class="bottom-tab touch-target"
        class:is-active={activeTab === 'memory'}
        aria-selected={activeTab === 'memory'}
        data-testid="tab-memory"
        onclick={() => void switchTab('memory')}
      >
        {$t('workspace.tabs.memory')}
      </button>
      <button
        type="button"
        role="tab"
        class="bottom-tab touch-target"
        class:is-active={activeTab === 'ai'}
        aria-selected={activeTab === 'ai'}
        data-testid="tab-ai"
        onclick={() => void switchTab('ai')}
      >
        {$t('workspace.tabs.ai')}
      </button>
    </div>

    {#if running}
      <button
        type="button"
        class="run-fab is-stop touch-target"
        data-testid="stop-btn"
        data-run-state={runState}
        onclick={handleStop}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <rect x="5" y="5" width="14" height="14" rx="2" />
        </svg>
        <span>{$t('workspace.stop')}</span>
      </button>
    {:else}
      <button
        type="button"
        class="run-fab touch-target"
        class:is-done={runState === 'done'}
        class:is-failed={runState === 'failed'}
        data-testid="run-btn"
        data-run-state={runState}
        onclick={handleRun}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <polygon points="6 4 20 12 6 20 6 4" />
        </svg>
        <span>{$t('workspace.run')}</span>
      </button>
    {/if}
  </nav>
</div>

<FileTreeDrawer
  open={drawerOpen}
  {project}
  {entries}
  {activeFile}
  {busy}
  onClose={() => {
    drawerOpen = false;
  }}
  onSelectFile={(path) => void openFile(path)}
  onCreateFile={handleCreateFile}
  onCreateFolder={handleCreateFolder}
  onRenameEntry={handleRenameOrMove}
  onMoveEntry={handleRenameOrMove}
  onDeleteEntry={handleDeleteEntry}
  onExportFile={handleExportSingleFile}
  onExportProject={handleExportProjectArchive}
  onImportFiles={handleImportIntoProject}
  onCloseProject={handleBack}
/>

<QuickOpenModal
  open={quickOpen}
  {entries}
  {activeFile}
  onClose={() => {
    quickOpen = false;
  }}
  onSelectFile={(path) => void openFile(path)}
/>

<EngineConsentModal
  open={consentOpen}
  items={consentItems}
  onApprove={(dontAskAgain) => finishConsentDialog(true, dontAskAgain)}
  onCancel={() => finishConsentDialog(false, false)}
/>

<ConfirmDialog
  open={leaveConfirmOpen}
  title={$t('workspace.leaveRunningTitle')}
  message={$t('workspace.leaveRunningMessage')}
  confirmLabel={$t('workspace.leaveRunningConfirm')}
  destructive={true}
  testId="leave-running-dialog"
  onConfirm={() => finishLeaveConfirm(true)}
  onClose={() => finishLeaveConfirm(false)}
/>

<style>
  .workspace-shell {
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    width: 100%;
    display: flex;
    flex-direction: column;
    background-color: var(--bg-primary);
    overflow: hidden;
  }

  .ws-topbar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: calc(52px + env(safe-area-inset-top, 0px));
    padding: calc(4px + env(safe-area-inset-top, 0px))
      calc(var(--space-2) + env(safe-area-inset-right, 0px)) 4px
      calc(var(--space-2) + env(safe-area-inset-left, 0px));
    background-color: var(--bg-header);
    border-bottom: 1px solid var(--border-hairline);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    z-index: 15;
  }

  .ws-topbar.is-collapsed {
    display: none;
  }

  .ws-topbar-left {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .ws-topbar-right {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
  }

  .icon-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    border-radius: var(--radius-sm);
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .icon-btn:hover {
    background-color: var(--bg-control);
  }

  .file-pill {
    min-height: var(--touch-target);
    min-width: 0;
    max-width: 100%;
    padding: 4px var(--space-2);
    border-radius: var(--radius-sm);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 1px;
    color: var(--text-primary);
    overflow: hidden;
    text-align: left;
  }

  .file-pill:hover {
    background-color: var(--bg-control);
  }

  .file-pill-project {
    max-width: 100%;
    font-size: 0.6875rem;
    line-height: 1.15;
    font-weight: 500;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .file-pill-name {
    max-width: 100%;
    font-size: 0.875rem;
    line-height: 1.25;
    font-weight: 650;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .save-pill {
    font-size: 0.72rem;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
    white-space: nowrap;
  }

  .save-pill.is-saving {
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .ws-error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    font-size: 0.8125rem;
    border-bottom: 1px solid var(--border-hairline);
  }

  .banner-close {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    font-size: 1.125rem;
    color: inherit;
  }

  .ws-stage {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }

  .stage-pane {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .stage-pane.is-hidden {
    display: none;
  }

  .stage-empty {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    padding: var(--space-6);
    text-align: center;
    color: var(--text-secondary);
    font-size: 0.9375rem;
  }

  .secondary-action {
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-weight: 600;
  }

  .ws-bottom-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 6px calc(var(--space-3) + env(safe-area-inset-right, 0px))
      calc(6px + env(safe-area-inset-bottom, 0px))
      calc(var(--space-3) + env(safe-area-inset-left, 0px));
    background-color: var(--bg-header);
    border-top: 1px solid var(--border-hairline);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
  }

  .ws-bottom-bar.is-keyboard-hidden {
    display: none;
  }

  .bottom-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .bottom-tab {
    flex: 1 1 0;
    min-width: 0;
    min-height: var(--touch-target);
    padding: 0 6px;
    border-radius: var(--radius-sm);
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .bottom-tab.is-active {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .run-fab {
    flex: 0 0 auto;
    min-height: var(--touch-target);
    min-width: 82px;
    padding: 0 var(--space-4);
    border-radius: var(--radius-pill);
    background-color: var(--color-emerald);
    color: var(--bg-primary);
    font-size: 0.875rem;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    box-shadow: var(--shadow-card);
  }

  .run-fab.is-stop {
    background-color: var(--color-crimson);
    color: #ffffff;
  }

  .run-fab:hover {
    filter: brightness(1.06);
  }
</style>
