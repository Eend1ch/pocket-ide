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
  import { checkProposedEditConflict } from '../../core/ai/diff';
  import { StdinHost } from '../../core/runner/stdin-channel';
  import { hasUnrecoverableRunOutput } from '../../core/navigation/history';
  import { normalizeWorkspacePath, resolveProjectPath } from '../../core/workspace/path';
  import type { Workspace } from '../../core/workspace/types';
  import type { Trace } from '../../core/trace/types';
  import type { AiApplyRequest, AiApplyResult } from '../ai/AiPanel.svelte';
  import AccessoryBar from '../accessory-bar/AccessoryBar.svelte';
  import Button from '../common/Button.svelte';
  import ConfirmDialog from '../common/ConfirmDialog.svelte';
  import EngineConsentModal from '../common/EngineConsentModal.svelte';
  import Icon from '../common/Icon.svelte';
  import ConsoleView, {
    type ConsoleLine,
    type NeedsEngineInfo,
  } from '../console/ConsoleView.svelte';
  import OutputSheet from '../console/OutputSheet.svelte';
  import { ConsoleOutputBuffer } from '../console/output-buffer';
  import CodeEditor from '../editor/CodeEditor.svelte';
  import type { CompletionChip } from '../editor/completions';
  import { createLayoutAutoSwitcher } from '../editor/lang-context';
  import type { SnippetKind } from '../editor/snippets';
  import type { KeyboardLayoutId } from '../keyboard/layouts';
  import {
    ACCESSORY_ROW_HEIGHT_PX,
    DEFAULT_BOTTOM_BAR_HEIGHT_PX,
    KEYBOARD_SETTLE_MS,
    computeKeyboardMetrics,
    computeWorkspaceBottomPadding,
    shouldShowAccessoryBar,
  } from '../editor/viewport';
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
  let outputSheetOpen = $state(false);
  let tabEnterDir = $state<-1 | 0 | 1>(0);
  let tabEnterSeq = $state(0);
  let tabListEl = $state<HTMLDivElement | null>(null);
  let tabIndicatorX = $state(0);
  let tabIndicatorW = $state(0);
  let tabIndicatorVisible = $state(false);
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
  let settledHasEditorSelection = $state(false);
  let editorTouchActive = $state(false);
  let isBinaryFile = $state(false);
  let binaryByteLength = $state(0);
  let saveState = $state<'idle' | 'saved' | 'saving' | 'dirty' | 'error'>('idle');
  let loadError = $state<{
    kind: 'project' | 'file';
    targetFile?: string;
    detail: string;
  } | null>(null);
  let errorBanner = $state<string | null>(null);
  let voiceFallbackHint = $state<string | null>(null);
  let voiceHintTimer: ReturnType<typeof setTimeout> | null = null;
  let busy = $state(false);
  let hasNextTabstop = $state(false);
  let hardwareKeyboardDetected = $state(false);
  let editorFocused = $state(false);
  let keyboardOpen = $state(false);
  let keyboardInset = $state(0);
  let pocketKeyboardOpen = $state(false);
  let pocketKeyboardHeight = $state(0);
  let pocketCompletions = $state<CompletionChip[]>([]);
  const layoutAutoSwitcher = createLayoutAutoSwitcher('ru');
  let pocketKeyboardLayout = $state<KeyboardLayoutId>('en');
  let bottomBarEl = $state<HTMLElement | null>(null);
  let bottomBarHeight = $state(DEFAULT_BOTTOM_BAR_HEIGHT_PX);
  let loadedProjectId = $state<string | null>(null);

  // Phase 2 runner, console, and preview state
  const consoleBuffer = new ConsoleOutputBuffer();
  let consoleLinesRef = $state.raw<ConsoleLine[]>([]);
  let consoleVersion = $state(0);
  let consoleDroppedCount = $state(0);
  let consoleFlushRaf: number | null = null;
  let consoleDiagnostics = $state<Diagnostic[]>([]);
  let consoleStdinPanelOpen = $state(false);
  let consoleScrollTop = $state(0);
  let runState = $state<RunState>('idle');
  const running = $derived(isActiveRunState(runState));
  let runStateTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRunFailed = $state(false);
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

  let activeRunHandle: RunHandle | null = null;
  let activeStdinHost: StdinHost | null = null;
  let runSeq = 0;

  let pendingKeyboardMetrics: { keyboardOpen: boolean; keyboardInset: number } | null = null;
  let keyboardSettleTimer: ReturnType<typeof setTimeout> | null = null;

  const isPocketMode = $derived((settings.keyboardMode ?? 'system') === 'pocket');
  const pocketKeyboardActive = $derived(
    isPocketMode &&
      pocketKeyboardOpen &&
      !keyboardOpen &&
      !hardwareKeyboardDetected &&
      activeTab === 'code' &&
      activeFile !== null &&
      !isBinaryFile &&
      loadError === null &&
      !drawerOpen &&
      !quickOpen &&
      !consentOpen,
  );

  const accessoryVisible = $derived(
    (!isPocketMode || hardwareKeyboardDetected) &&
      shouldShowAccessoryBar({
        mode: settings.accessoryBarMode,
        activeTab,
        hasTextFile: activeFile !== null && !isBinaryFile && loadError === null,
        overlayOpen: drawerOpen || quickOpen || consentOpen,
        editorFocused,
        keyboardOpen,
        hardwareKeyboardDetected,
      }),
  );

  const selectionStripVisible = $derived(
    !pocketKeyboardActive &&
      activeTab === 'code' &&
      activeFile !== null &&
      !isBinaryFile &&
      loadError === null &&
      !drawerOpen &&
      !quickOpen &&
      !consentOpen &&
      settledHasEditorSelection,
  );

  const stageBottomPadding = $derived(
    activeTab === 'code'
      ? pocketKeyboardActive
        ? Math.max(0, pocketKeyboardHeight - bottomBarHeight)
        : computeWorkspaceBottomPadding({
            keyboardOpen,
            keyboardInset,
            accessoryVisible,
            accessoryHeight: ACCESSORY_ROW_HEIGHT_PX,
            bottomBarHeight,
          })
      : 0,
  );

  let wasKeyboardOpen = false;
  $effect(() => {
    const isNowOpen = keyboardOpen || pocketKeyboardActive;
    if (isNowOpen && !wasKeyboardOpen && (editorFocused || pocketKeyboardActive) && activeTab === 'code') {
      window.requestAnimationFrame(() => {
        editorRef?.scrollCaretIntoView();
      });
    }
    wasKeyboardOpen = isNowOpen;
  });

  $effect(() => {
    if (!isPocketMode || hardwareKeyboardDetected || activeTab !== 'code') {
      pocketKeyboardOpen = false;
    }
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

  function cancelConsoleFlush(): void {
    if (consoleFlushRaf !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(consoleFlushRaf);
      consoleFlushRaf = null;
    }
  }

  function flushConsoleNow(): void {
    cancelConsoleFlush();
    const snap = consoleBuffer.flush();
    if (!snap) return;
    consoleLinesRef = snap.lines;
    consoleDroppedCount = snap.droppedCount;
    consoleVersion = snap.version;
  }

  function scheduleConsoleFlush(): void {
    if (consoleFlushRaf !== null) return;
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      flushConsoleNow();
      return;
    }
    consoleFlushRaf = window.requestAnimationFrame(() => {
      consoleFlushRaf = null;
      flushConsoleNow();
    });
  }

  function appendConsoleLine(
    stream: 'stdout' | 'stderr' | 'info',
    text: string,
    diagnostic?: Diagnostic,
  ): void {
    consoleBuffer.pushLine(stream, text, diagnostic);
    flushConsoleNow();
  }

  function appendStreamChunk(stream: 'stdout' | 'stderr', rawChunk: string): void {
    if (!rawChunk) return;
    consoleBuffer.pushChunk(stream, rawChunk);
    scheduleConsoleFlush();
  }

  function resetConsoleOutput(): void {
    cancelConsoleFlush();
    const snap = consoleBuffer.clear();
    consoleLinesRef = snap.lines;
    consoleDroppedCount = snap.droppedCount;
    consoleVersion = snap.version;
    consoleDiagnostics = [];
    lastRunFailed = false;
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
      saveState = 'error';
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
    if (activeFile === relPath && dirtyFilePath !== relPath && loadError === null) {
      drawerOpen = false;
      outputSheetOpen = false;
      activeTab = 'code';
      return;
    }

    await flushPendingSave();
    errorBanner = null;
    loadError = null;
    saveState = 'idle';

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
      outputSheetOpen = false;
      activeTab = 'code';
      await persistOpenFile(relPath);
    } catch (err) {
      saveState = 'error';
      drawerOpen = false;
      outputSheetOpen = false;
      activeTab = 'code';
      loadError = {
        kind: 'file',
        targetFile: relPath,
        detail: err instanceof Error ? err.message : String(err),
      };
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
    lastRunFailed = next === 'failed';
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
    flushConsoleNow();
    installProgress = null;
    waitingForStdin = false;
    lastRunFailed = false;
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
    loadError = null;
    saveState = 'idle';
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
      saveState = 'error';
      loadError = {
        kind: 'project',
        detail: err instanceof Error ? err.message : String(err),
      };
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

  async function handleApplyAiCode(req: AiApplyRequest): Promise<AiApplyResult> {
    const targetPath = req.targetFilePath;
    if (!targetPath) {
      return { status: 'conflict', reason: 'file_missing' };
    }

    const exists = entries.some((entry) => entry.kind === 'file' && entry.path === targetPath);
    const fullPath = resolveProjectPath(project.id, targetPath);
    if (!exists && !(await workspace.exists(fullPath))) {
      return { status: 'conflict', reason: 'file_missing' };
    }

    let currentContent = '';
    if (activeFile === targetPath && !isBinaryFile && editorRef) {
      currentContent = editorRef.getValue();
    } else {
      try {
        const bytes = await workspace.read(fullPath);
        currentContent = textDecoder.decode(bytes);
      } catch {
        return { status: 'conflict', reason: 'file_missing' };
      }
    }

    if (!req.force) {
      const conflict = checkProposedEditConflict({
        currentContent,
        mode: req.mode,
        selectionRange: req.selectionRange,
        expectedContent: req.expectedContent,
        expectedFullContent: req.expectedFullContent,
      });
      if (conflict !== 'none') {
        return { status: 'conflict', reason: conflict };
      }
    }

    if (activeFile !== targetPath) {
      await openFile(targetPath);
      await tick();
    }

    if (activeFile !== targetPath || isBinaryFile || !editorRef) {
      return { status: 'conflict', reason: 'file_missing' };
    }

    const liveDoc = editorRef.getValue();
    const from =
      req.mode === 'selection' && req.selectionRange
        ? Math.max(0, Math.min(req.selectionRange.from, liveDoc.length))
        : 0;
    const to =
      req.mode === 'selection' && req.selectionRange
        ? Math.max(from, Math.min(req.selectionRange.to, liveDoc.length))
        : liveDoc.length;

    const applied = editorRef.applyUndoableEdit(from, to, req.proposedCode);
    if (!applied) {
      return { status: 'conflict', reason: 'file_missing' };
    }

    const nextValue = editorRef.getValue();
    fileContent = nextValue;
    dirtyFilePath = targetPath;
    dirtyText = nextValue;
    saveState = 'saving';
    await flushPendingSave();
    return { status: 'applied' };
  }

  async function handleSaveNow(): Promise<void> {
    await flushPendingSave();
  }

  const TAB_ORDER: readonly WorkspaceTab[] = ['code', 'output', 'preview', 'memory', 'ai'];

  function measureTabIndicator(): void {
    if (!tabListEl) return;
    const activeBtn = tabListEl.querySelector<HTMLElement>('.bottom-tab.is-active');
    if (!activeBtn) {
      tabIndicatorVisible = false;
      return;
    }
    const listRect = tabListEl.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (btnRect.width <= 0) {
      tabIndicatorVisible = false;
      return;
    }
    const pad = 8;
    tabIndicatorX = Math.round(btnRect.left - listRect.left + pad);
    tabIndicatorW = Math.max(12, Math.round(btnRect.width - pad * 2));
    tabIndicatorVisible = true;
  }

  $effect(() => {
    void activeTab;
    void project.lang;
    const el = tabListEl;
    if (!el) return;
    void tick().then(measureTabIndicator);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureTabIndicator);
    ro.observe(el);
    return () => ro.disconnect();
  });

  async function switchTab(next: WorkspaceTab): Promise<void> {
    if (activeTab === next) {
      if (next === 'code' && outputSheetOpen) {
        outputSheetOpen = false;
      }
      return;
    }
    const prevIdx = TAB_ORDER.indexOf(activeTab);
    const nextIdx = TAB_ORDER.indexOf(next);
    tabEnterDir = nextIdx >= prevIdx ? 1 : -1;
    tabEnterSeq += 1;
    outputSheetOpen = false;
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
    flushConsoleNow();
    return hasUnrecoverableRunOutput(running, consoleLinesRef);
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
      outputSheetOpen = false;
      previewMounted = true;
      activeTab = 'preview';
      previewReloadSignal += 1;
    } else if (activeTab === 'code') {
      outputSheetOpen = true;
    } else {
      outputSheetOpen = false;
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
      flushConsoleNow();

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
      flushConsoleNow();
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
        outputSheetOpen = false;
        activeTab = 'code';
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

  function commitPendingKeyboardMetrics(): void {
    if (keyboardSettleTimer !== null) {
      clearTimeout(keyboardSettleTimer);
      keyboardSettleTimer = null;
    }
    if (!pendingKeyboardMetrics) return;
    const next = pendingKeyboardMetrics;
    pendingKeyboardMetrics = null;
    keyboardOpen = next.keyboardOpen;
    keyboardInset = next.keyboardInset;
  }

  $effect(() => {
    if (!editorTouchActive && pendingKeyboardMetrics) {
      if (keyboardSettleTimer !== null) {
        clearTimeout(keyboardSettleTimer);
      }
      keyboardSettleTimer = setTimeout(() => {
        commitPendingKeyboardMetrics();
      }, KEYBOARD_SETTLE_MS);
    }
  });

  onMount(() => {
    let vvRaf = 0;

    const measureBottomBar = () => {
      if (bottomBarEl) {
        const h = Math.round(bottomBarEl.getBoundingClientRect().height);
        if (h > 0) {
          bottomBarHeight = h;
        }
      }
    };

    const syncViewportMetrics = (immediate = false) => {
      vvRaf = 0;
      if (typeof window === 'undefined' || !window.visualViewport) {
        keyboardOpen = false;
        keyboardInset = 0;
        pendingKeyboardMetrics = null;
        return;
      }
      const vv = window.visualViewport;
      const next = computeKeyboardMetrics(window.innerHeight, vv.height, vv.offsetTop);

      if (immediate || (!next.keyboardOpen && next.keyboardInset === 0 && !editorTouchActive)) {
        pendingKeyboardMetrics = next;
        commitPendingKeyboardMetrics();
        return;
      }

      pendingKeyboardMetrics = next;
      if (editorTouchActive) {
        return;
      }
      if (keyboardSettleTimer !== null) {
        clearTimeout(keyboardSettleTimer);
      }
      keyboardSettleTimer = setTimeout(() => {
        commitPendingKeyboardMetrics();
      }, KEYBOARD_SETTLE_MS);
    };
    const scheduleViewportSync = () => {
      if (vvRaf) return;
      vvRaf = window.requestAnimationFrame(() => syncViewportMetrics(false));
    };
    const onVvScroll = () => {
      if (!keyboardOpen) return;
      scheduleViewportSync();
    };

    measureBottomBar();
    syncViewportMetrics(true);
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    vv?.addEventListener('resize', scheduleViewportSync, { passive: true });
    vv?.addEventListener('scroll', onVvScroll, { passive: true });
    window.addEventListener('resize', measureBottomBar, { passive: true });

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave();
      }
    };
    const onPageHide = () => {
      void flushPendingSave();
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        pocketKeyboardOpen = false;
        pocketKeyboardHeight = 0;
      }
    };
    document.addEventListener('visibilitychange', onVisibility, { passive: true });
    document.addEventListener('focusin', onFocusIn, { passive: true });
    window.addEventListener('pagehide', onPageHide, { passive: true });
    return () => {
      if (vvRaf) {
        window.cancelAnimationFrame(vvRaf);
      }
      if (keyboardSettleTimer !== null) {
        clearTimeout(keyboardSettleTimer);
        keyboardSettleTimer = null;
      }
      vv?.removeEventListener('resize', scheduleViewportSync);
      vv?.removeEventListener('scroll', onVvScroll);
      window.removeEventListener('resize', measureBottomBar);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('pagehide', onPageHide);
    };
  });

  function handleVoiceFallbackToSystem(): void {
    pocketKeyboardOpen = false;
    pocketKeyboardHeight = 0;
    voiceFallbackHint = $t('voice.fallbackHint');
    if (voiceHintTimer !== null) clearTimeout(voiceHintTimer);
    voiceHintTimer = setTimeout(() => {
      voiceFallbackHint = null;
      voiceHintTimer = null;
    }, 5000);
    void onUpdateSettings({ ...settings, keyboardMode: 'system' });
    window.requestAnimationFrame(() => {
      editorRef?.focus();
    });
  }

  onDestroy(() => {
    cancelConsoleFlush();
    if (keyboardSettleTimer !== null) {
      clearTimeout(keyboardSettleTimer);
      keyboardSettleTimer = null;
    }
    if (voiceHintTimer !== null) {
      clearTimeout(voiceHintTimer);
      voiceHintTimer = null;
    }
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
  <header class="ws-topbar safe-top safe-x">
    <div class="ws-topbar-left">
      <Button
        variant="quiet"
        iconOnly
        ariaLabel={$t('common.back')}
        title={$t('common.back')}
        testId="back-home-btn"
        onclick={handleBack}
      >
        <Icon name="back" size={18} />
      </Button>

      <Button
        variant="quiet"
        iconOnly
        ariaLabel={$t('workspace.openFiles')}
        title={$t('workspace.openFiles')}
        testId="toggle-files-btn"
        onclick={() => {
          drawerOpen = !drawerOpen;
        }}
      >
        <Icon name="folder" size={18} />
      </Button>

      <button
        type="button"
        class="file-pill touch-target"
        title={$t('workspace.quickOpen')}
        data-testid="quick-open-btn"
        onclick={() => {
          quickOpen = true;
        }}
      >
        {#if activeFile}
          <span class="file-pill-name mono" data-testid="active-file-label">
            {activeFile}
          </span>
        {:else}
          <span class="file-pill-name">{project.name}</span>
        {/if}
        {#if saveState !== 'idle' && loadError === null}
          <span
            class="save-indicator"
            class:is-saving={saveState === 'saving' || saveState === 'dirty'}
            class:is-error={saveState === 'error'}
            data-testid="save-status"
            title={saveState === 'saved'
              ? $t('workspace.saved')
              : saveState === 'error'
                ? $t('common.error')
                : $t('workspace.saving')}
          >
            <span class="save-dot" aria-hidden="true"></span>
            {#if saveState === 'error'}
              <span class="save-error-text">{$t('common.error')}</span>
            {:else}
              <span class="sr-only">
                {saveState === 'saved' ? $t('workspace.saved') : $t('workspace.saving')}
              </span>
            {/if}
          </span>
        {/if}
      </button>
    </div>

    <div class="ws-topbar-right">
      {#if activeTab === 'code' && activeFile && !isBinaryFile && loadError === null}
        <Button
          variant="quiet"
          iconOnly
          ariaLabel={$t('common.search')}
          title={$t('common.search')}
          testId="editor-search-btn"
          onclick={() => editorRef?.openSearch()}
        >
          <Icon name="search" size={18} />
        </Button>
      {/if}

      <Button
        variant="quiet"
        iconOnly
        ariaLabel={$t('home.settings')}
        title={$t('home.settings')}
        testId="workspace-settings-btn"
        onclick={() => onOpenSettings('general')}
      >
        <Icon name="settings" size={18} />
      </Button>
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

  {#if voiceFallbackHint}
    <div class="ws-voice-hint safe-x" role="status" data-testid="voice-fallback-hint">
      <span>{voiceFallbackHint}</span>
      <button
        type="button"
        class="banner-close"
        aria-label={$t('common.close')}
        onclick={() => {
          voiceFallbackHint = null;
        }}
      >
        ×
      </button>
    </div>
  {/if}

  <main
    class="ws-stage"
    style:padding-bottom={stageBottomPadding > 0 ? `${stageBottomPadding}px` : undefined}
  >
    <div class="stage-pane" class:is-hidden={activeTab !== 'code'}>
      {#if loadError}
        <div class="stage-empty" role="alert" data-testid="workspace-load-error">
          <div class="load-error-card">
            <h2 class="load-error-title">{$t('workspace.loadErrorTitle')}</h2>
            <p class="load-error-desc">{$t('workspace.loadErrorSummary')}</p>
            <div class="load-error-actions">
              <Button
                variant="primary"
                testId="load-error-retry-btn"
                onclick={() => {
                  const err = loadError;
                  if (err?.kind === 'file' && err.targetFile) {
                    void openFile(err.targetFile);
                  } else {
                    void loadProjectState();
                  }
                }}
              >
                {$t('workspace.retry')}
              </Button>
              <Button
                variant="secondary"
                testId="load-error-export-btn"
                onclick={() =>
                  void exportProjectZip(workspace, project.id, project.name, {
                    bestEffort: true,
                  }).catch((exportErr) => {
                    errorBanner =
                      exportErr instanceof Error ? exportErr.message : String(exportErr);
                  })}
              >
                {$t('workspace.exportRecovery')}
              </Button>
            </div>
            <details class="load-error-details">
              <summary>{$t('common.details')}</summary>
              <pre class="load-error-raw mono">{loadError.detail}</pre>
            </details>
          </div>
        </div>
      {:else if activeFile}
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
            keyboardMode={settings.keyboardMode ?? 'system'}
            keyboardCompatMode={Boolean(settings.keyboardCompatMode)}
            pocketKeyboardOpen={pocketKeyboardActive}
            {hardwareKeyboardDetected}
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
            onSettledHasSelectionChange={(hasSel) => {
              settledHasEditorSelection = hasSel;
            }}
            onTouchInteractionChange={(active) => {
              editorTouchActive = active;
            }}
            onSelectionChange={(sel) => {
              editorSelection = sel;
            }}
            onCompletionsChange={(chips) => {
              pocketCompletions = chips;
            }}
            onSyntaxZoneChange={(zone) => {
              pocketKeyboardLayout = layoutAutoSwitcher.onZoneChange(
                zone,
                settings.keyboardTextLang ?? 'ru',
                settings.keyboardAutoSwitch ?? true,
              );
            }}
            onEditorTap={() => {
              if (isPocketMode && !hardwareKeyboardDetected) {
                pocketKeyboardOpen = true;
              }
            }}
            onFocusChange={(focused) => {
              editorFocused = focused;
              if (focused && isPocketMode && !hardwareKeyboardDetected && activeTab === 'code') {
                pocketKeyboardOpen = true;
              }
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

    {#snippet consolePane()}
      <ConsoleView
        lines={consoleLinesRef}
        outputVersion={consoleVersion}
        droppedCount={consoleDroppedCount}
        diagnostics={consoleDiagnostics}
        {running}
        failed={runState === 'failed' || lastRunFailed}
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
    {/snippet}

    {#if activeTab === 'output'}
      {#key tabEnterSeq}
        <div
          class="stage-pane"
          class:is-enter-right={tabEnterDir > 0}
          class:is-enter-left={tabEnterDir < 0}
          data-testid="tab-panel-output"
        >
          {@render consolePane()}
        </div>
      {/key}
    {:else if outputSheetOpen && activeTab === 'code'}
      <OutputSheet
        onClose={() => {
          outputSheetOpen = false;
        }}
      >
        {@render consolePane()}
      </OutputSheet>
    {/if}

    {#if previewMounted}
      <div
        class="stage-pane"
        class:is-hidden={activeTab !== 'preview'}
        class:is-enter-right={activeTab === 'preview' && tabEnterDir > 0}
        class:is-enter-left={activeTab === 'preview' && tabEnterDir < 0}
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
      {#key tabEnterSeq}
        <div
          class="stage-pane"
          class:is-enter-right={tabEnterDir > 0}
          class:is-enter-left={tabEnterDir < 0}
          data-testid="tab-panel-memory"
        >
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
      {/key}
    {/if}

    {#if aiVisited}
      <div
        class="stage-pane"
        class:is-hidden={activeTab !== 'ai'}
        class:is-enter-right={activeTab === 'ai' && tabEnterDir > 0}
        class:is-enter-left={activeTab === 'ai' && tabEnterDir < 0}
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
            onApplyCode={(req) => handleApplyAiCode(req)}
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
    overlayBottomPx={bottomBarHeight}
    onInsertSymbol={(text) => editorRef?.insertText(text)}
    onBackspace={() => editorRef?.backspaceAction()}
    onMoveCursor={(dir) => editorRef?.moveCursor(dir)}
    onUndo={() => editorRef?.undoAction()}
    onRedo={() => editorRef?.redoAction()}
    onTriggerSnippet={(kind: SnippetKind) => editorRef?.insertSnippetKind(kind)}
    onNextTabstop={() => editorRef?.nextSnippetTabstop()}
    onDismissKeyboard={() => editorRef?.blur()}
    onSwitchToPocketKeyboard={() => {
      editorRef?.blur();
      void onUpdateSettings({ ...settings, keyboardMode: 'pocket' });
      pocketKeyboardOpen = true;
      window.requestAnimationFrame(() => {
        editorRef?.focus();
      });
    }}
    onIndent={() => editorRef?.indentSelection()}
    onOutdent={() => editorRef?.outdentSelection()}
    onToggleComment={() => editorRef?.toggleCommentSelection()}
    onDuplicateLine={() => editorRef?.duplicateLineAction()}
    onMoveLineUp={() => editorRef?.moveLineUpAction()}
    onMoveLineDown={() => editorRef?.moveLineDownAction()}
  />

  {#if isPocketMode}
    {#await import('../keyboard/CodeKeyboard.svelte') then kbMod}
      {@const CodeKeyboard = kbMod.default}
      <CodeKeyboard
        open={pocketKeyboardActive}
        lang={project.lang}
        layout={pocketKeyboardLayout}
        completions={pocketCompletions}
        onInsertText={(text) => editorRef?.insertText(text)}
        onReplaceLastChar={(text) => editorRef?.replaceLastChar(text)}
        onBackspace={() => editorRef?.backspaceAction()}
        onBackspaceWord={() => editorRef?.backspaceWordAction()}
        onMoveCursor={(dir) => editorRef?.moveCursor(dir)}
        onEnter={() => editorRef?.enterAction()}
        onTab={() => editorRef?.tabAction()}
        onApplyCompletion={(chip) => editorRef?.applyCompletionChip(chip)}
        onCycleLayout={() => {
          pocketKeyboardLayout = layoutAutoSwitcher.onManualToggle(
            settings.keyboardTextLang ?? 'ru',
          );
        }}
        onSwitchToSystem={() => {
          pocketKeyboardOpen = false;
          pocketKeyboardHeight = 0;
          void onUpdateSettings({ ...settings, keyboardMode: 'system' });
          window.requestAnimationFrame(() => {
            editorRef?.focus();
          });
        }}
        onVoiceFallbackToSystem={handleVoiceFallbackToSystem}
        onDismiss={() => {
          pocketKeyboardOpen = false;
          pocketKeyboardHeight = 0;
          editorRef?.blur();
        }}
        onHeightChange={(h) => {
          pocketKeyboardHeight = h;
        }}
      />
    {/await}
  {/if}

  <nav
    bind:this={bottomBarEl}
    class="ws-bottom-bar safe-bottom safe-x"
    aria-label={project.name}
  >
    <div bind:this={tabListEl} class="bottom-tabs" role="tablist">
      <span
        class="tab-active-indicator"
        class:is-visible={tabIndicatorVisible}
        style:transform={`translate3d(${tabIndicatorX}px, 0, 0) scaleX(${tabIndicatorW})`}
        aria-hidden="true"
      ></span>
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
      {#if project.lang === 'python'}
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
      {/if}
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
        <span class="run-glyph is-stop-wrap" aria-hidden="true">
          <svg class="run-progress-ring" width="18" height="18" viewBox="0 0 18 18">
            <circle cx="9" cy="9" r="7.5" fill="none" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.5" />
            <circle cx="9" cy="9" r="7.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="16 32" stroke-linecap="round" />
          </svg>
          <span class="run-stop-core"></span>
        </span>
        <span>{$t('workspace.stop')}</span>
      </button>
    {:else}
      <button
        type="button"
        class="run-fab touch-target"
        class:is-loading={runState === 'loading'}
        class:is-done={runState === 'done'}
        class:is-failed={runState === 'failed'}
        data-testid="run-btn"
        data-run-state={runState}
        onclick={handleRun}
      >
        {#if runState === 'loading'}
          <span class="run-glyph" aria-hidden="true">
            <svg class="run-progress-ring" width="18" height="18" viewBox="0 0 18 18">
              <circle cx="9" cy="9" r="7.5" fill="none" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.5" />
              <circle cx="9" cy="9" r="7.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="16 32" stroke-linecap="round" />
            </svg>
          </span>
        {:else if runState === 'done'}
          <span class="run-glyph is-check-pop" aria-hidden="true">
            <Icon name="check" size={16} />
          </span>
        {:else if runState === 'failed'}
          <span class="run-glyph" aria-hidden="true">
            <Icon name="alert" size={16} />
          </span>
        {:else}
          <Icon name="play" size={16} />
        {/if}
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
    gap: var(--space-1);
    min-height: calc(52px + env(safe-area-inset-top, 0px));
    padding: calc(var(--space-1) + env(safe-area-inset-top, 0px))
      calc(var(--space-2) + env(safe-area-inset-right, 0px)) var(--space-1)
      calc(var(--space-2) + env(safe-area-inset-left, 0px));
    background-color: var(--bg-header);
    border-bottom: 1px solid var(--border-hairline);
    z-index: 15;
  }

  .ws-topbar-left {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    flex: 1 1 auto;
  }

  .ws-topbar-right {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: 0 0 auto;
  }

  .file-pill {
    flex: 1 1 auto;
    min-height: var(--touch-target);
    min-width: 0;
    max-width: 100%;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: flex-start;
    gap: var(--space-2);
    color: var(--text-primary);
    overflow: hidden;
    text-align: left;
  }

  @media (hover: hover) {
    .file-pill:hover {
      background-color: var(--bg-control);
    }
  }

  .file-pill-name {
    min-width: 0;
    font-size: var(--text-base);
    line-height: 1.25;
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .save-indicator {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
  }

  .save-dot {
    width: 6px;
    height: 6px;
    border-radius: var(--radius-pill);
    background-color: var(--color-emerald-dot);
    opacity: 0.72;
  }

  .save-indicator.is-saving .save-dot {
    background-color: var(--color-amber-dot);
    opacity: 1;
  }

  .save-indicator.is-error {
    gap: var(--space-1);
    color: var(--color-crimson);
  }

  .save-indicator.is-error .save-dot {
    background-color: var(--color-crimson-dot);
    opacity: 1;
  }

  .save-error-text {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .ws-error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    font-size: var(--text-sm);
    border-bottom: 1px solid var(--border-hairline);
  }

  .ws-voice-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    background-color: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: var(--text-sm);
    border-bottom: 1px solid var(--border-hairline);
  }

  .banner-close {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    border: 0;
    background: transparent;
    font-size: var(--text-lg);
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

  .stage-pane.is-enter-right {
    animation: pane-enter-right 200ms var(--ease-ios);
  }

  .stage-pane.is-enter-left {
    animation: pane-enter-left 200ms var(--ease-ios);
  }

  .stage-pane.is-hidden {
    display: none;
  }

  @keyframes pane-enter-right {
    from {
      opacity: 0.9;
      transform: translate3d(16px, 0, 0);
    }
    to {
      opacity: 1;
      transform: translate3d(0, 0, 0);
    }
  }

  @keyframes pane-enter-left {
    from {
      opacity: 0.9;
      transform: translate3d(-16px, 0, 0);
    }
    to {
      opacity: 1;
      transform: translate3d(0, 0, 0);
    }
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
    font-size: var(--text-base);
  }

  .secondary-action {
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border: 0;
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
  }

  .load-error-card {
    width: 100%;
    max-width: 380px;
    padding: var(--space-5);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    text-align: center;
  }

  .load-error-title {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .load-error-desc {
    margin: 0;
    font-size: var(--text-sm);
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .load-error-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-2);
    width: 100%;
  }

  .load-error-details {
    width: 100%;
    text-align: left;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .load-error-details summary {
    cursor: pointer;
    min-height: var(--touch-target);
    display: inline-flex;
    align-items: center;
  }

  .load-error-raw {
    margin: var(--space-1) 0 0;
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background-color: var(--bg-primary);
    color: var(--text-secondary);
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: anywhere;
  }

  .ws-bottom-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) calc(var(--space-2) + env(safe-area-inset-right, 0px))
      max(var(--space-2), env(safe-area-inset-bottom, 0px))
      calc(var(--space-2) + env(safe-area-inset-left, 0px));
    background-color: var(--bg-header);
    border-top: 1px solid var(--border-hairline);
  }

  .bottom-tabs {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    flex: 1 1 auto;
  }

  .tab-active-indicator {
    position: absolute;
    left: 0;
    bottom: var(--space-1);
    width: 1px;
    height: 2px;
    border-radius: var(--radius-pill);
    background-color: var(--accent);
    transform-origin: left center;
    opacity: 0;
    pointer-events: none;
    transition:
      transform 220ms var(--ease-ios),
      opacity var(--duration-fast) var(--ease-out);
  }

  .tab-active-indicator.is-visible {
    opacity: 1;
  }

  .bottom-tab {
    position: relative;
    flex: 1 1 0;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .bottom-tab.is-active {
    color: var(--text-primary);
    font-weight: var(--weight-semibold);
  }

  .run-fab {
    flex: 0 0 auto;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-md);
    background-color: var(--primary-btn-bg);
    color: var(--primary-btn-fg);
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    white-space: nowrap;
    transition: transform 180ms var(--ease-ios), opacity 180ms var(--ease-ios);
  }

  .run-fab.is-stop {
    background-color: var(--color-crimson);
    color: var(--danger-fg);
  }

  .run-fab.is-done {
    background-color: var(--color-emerald);
    color: var(--emerald-fg);
  }

  .run-fab.is-failed {
    background-color: var(--color-crimson);
    color: var(--danger-fg);
    animation: run-error-shake 280ms var(--ease-ios);
  }

  .run-glyph {
    position: relative;
    width: 18px;
    height: 18px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .run-progress-ring {
    animation: ws-run-spin 0.9s linear infinite;
  }

  .run-stop-core {
    position: absolute;
    width: 6px;
    height: 6px;
    border-radius: var(--radius-xs);
    background-color: currentColor;
  }

  .is-check-pop {
    animation: run-check-pop 240ms var(--ease-ios);
  }

  @keyframes ws-run-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes run-check-pop {
    0% {
      opacity: 0;
      transform: scale(0.6);
    }
    65% {
      opacity: 1;
      transform: scale(1.12);
    }
    100% {
      opacity: 1;
      transform: scale(1);
    }
  }

  @keyframes run-error-shake {
    0%,
    100% {
      transform: translate3d(0, 0, 0);
    }
    25% {
      transform: translate3d(-3px, 0, 0);
    }
    50% {
      transform: translate3d(3px, 0, 0);
    }
    75% {
      transform: translate3d(-2px, 0, 0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .stage-pane.is-enter-right,
    .stage-pane.is-enter-left,
    .run-progress-ring,
    .is-check-pop,
    .run-fab.is-failed {
      animation: none;
    }

    .tab-active-indicator,
    .run-fab {
      transition: none;
    }
  }
</style>
