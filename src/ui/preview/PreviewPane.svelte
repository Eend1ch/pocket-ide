<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t } from '../../core/i18n';
  import { buildPreviewUrl } from '../../core/preview/sw-bridge';
  import { resolveProjectPath } from '../../core/workspace/path';
  import type { Workspace } from '../../core/workspace/types';

  export type PreviewConsoleLevel = 'log' | 'info' | 'warn' | 'error';

  export interface PreviewConsoleEntry {
    level: PreviewConsoleLevel;
    text: string;
    file?: string;
    line?: number;
  }

  interface Props {
    workspace: Workspace;
    projectId: string;
    entryPath?: string;
    reloadSignal?: number;
    active?: boolean;
    onConsoleMessage?: (entry: PreviewConsoleEntry) => void;
  }

  let {
    workspace,
    projectId,
    entryPath = 'index.html',
    reloadSignal = 0,
    active = true,
    onConsoleMessage,
  }: Props = $props();

  const WATCH_DEBOUNCE_MS = 350;

  let revision = $state(0);
  let isFullscreen = $state(false);
  let isLoading = $state(true);
  let entryExists = $state(true);

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastProjectKey: string | undefined;
  let lastReloadSignal: number | undefined;
  let pendingRefreshWhileHidden = false;
  let existsCheckSeq = 0;

  const effectiveEntry = $derived(entryPath.trim() || 'index.html');

  const iframeSrc = $derived.by(() => {
    try {
      const url = buildPreviewUrl(projectId, effectiveEntry);
      return `${url}?t=${revision}`;
    } catch {
      return '';
    }
  });

  function clearDebounceTimer(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  async function verifyEntryExists(): Promise<void> {
    const seq = ++existsCheckSeq;
    const currentProjectId = projectId;
    const currentEntry = effectiveEntry;

    try {
      const fullPath = resolveProjectPath(currentProjectId, currentEntry);
      const exists = await workspace.exists(fullPath);
      if (seq !== existsCheckSeq) return;
      entryExists = exists;
      if (!exists) {
        isLoading = false;
      }
    } catch {
      if (seq !== existsCheckSeq) return;
      entryExists = false;
      isLoading = false;
    }
  }

  function triggerRefresh(): void {
    clearDebounceTimer();
    isLoading = true;
    revision += 1;
    void verifyEntryExists();
  }

  function scheduleDebouncedRefresh(): void {
    if (!active) {
      pendingRefreshWhileHidden = true;
      clearDebounceTimer();
      return;
    }
    clearDebounceTimer();
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      triggerRefresh();
    }, WATCH_DEBOUNCE_MS);
  }

  $effect(() => {
    if (active && pendingRefreshWhileHidden) {
      pendingRefreshWhileHidden = false;
      triggerRefresh();
    }
  });

  $effect(() => {
    const projectKey = `${projectId}\0${effectiveEntry}`;
    if (lastProjectKey !== projectKey) {
      lastProjectKey = projectKey;
      pendingRefreshWhileHidden = false;
      clearDebounceTimer();
      entryExists = true;
      isLoading = true;
      revision += 1;
      void verifyEntryExists();
    }
  });

  $effect(() => {
    const currentSignal = reloadSignal;
    if (lastReloadSignal !== undefined && currentSignal !== lastReloadSignal) {
      if (active) {
        triggerRefresh();
      } else {
        pendingRefreshWhileHidden = true;
      }
    }
    lastReloadSignal = currentSignal;
  });

  $effect(() => {
    const currentWs = workspace;
    const currentProjectId = projectId;
    const projectRoot = `projects/${currentProjectId}`;
    const projectPrefix = `${projectRoot}/`;
    const configPath = `${projectPrefix}project.json`;

    const unsubscribe = currentWs.watch((event) => {
      const touchesProject =
        event.path === projectRoot ||
        event.path.startsWith(projectPrefix) ||
        (event.targetPath !== undefined &&
          (event.targetPath === projectRoot ||
            event.targetPath.startsWith(projectPrefix)));

      if (!touchesProject || event.path === configPath) {
        return;
      }

      scheduleDebouncedRefresh();
    });

    return () => {
      unsubscribe();
    };
  });

  onDestroy(() => {
    clearDebounceTimer();
  });

  function isConsoleLevel(value: unknown): value is PreviewConsoleLevel {
    return (
      value === 'log' ||
      value === 'info' ||
      value === 'warn' ||
      value === 'error'
    );
  }

  function normalizeConsoleFile(rawFile: unknown): string | undefined {
    if (typeof rawFile !== 'string' || rawFile.length === 0) {
      return undefined;
    }
    if (typeof window === 'undefined') {
      return rawFile;
    }
    try {
      const sampleUrl = buildPreviewUrl(projectId, 'index.html');
      const prefixPath = sampleUrl.slice(
        0,
        sampleUrl.length - 'index.html'.length,
      );
      const fullPrefix = `${window.location.origin}${prefixPath}`;
      if (rawFile.startsWith(fullPrefix)) {
        const stripped =
          rawFile.slice(fullPrefix.length).split('?')[0]?.split('#')[0] ?? '';
        return stripped || undefined;
      }
    } catch {
      // Fall back to raw file string when path normalization fails.
    }
    return rawFile;
  }

  function handleWindowMessage(event: MessageEvent<unknown>): void {
    if (typeof window === 'undefined') return;
    if (event.origin !== window.location.origin) return;

    const payload = event.data as Record<string, unknown> | null | undefined;
    if (
      !payload ||
      typeof payload !== 'object' ||
      payload.type !== 'pocket-ide:preview-console'
    ) {
      return;
    }

    if (!onConsoleMessage) return;

    const level = isConsoleLevel(payload.level) ? payload.level : 'log';
    const rawArgs = Array.isArray(payload.args) ? payload.args : [];
    const text = rawArgs
      .map((arg) => (typeof arg === 'string' ? arg : String(arg)))
      .join(' ');
    const file = normalizeConsoleFile(payload.file);
    const line =
      typeof payload.line === 'number' &&
      Number.isFinite(payload.line) &&
      payload.line > 0
        ? payload.line
        : undefined;

    onConsoleMessage({
      level,
      text,
      ...(file ? { file } : {}),
      ...(line !== undefined ? { line } : {}),
    });
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (isFullscreen && event.key === 'Escape') {
      event.preventDefault();
      isFullscreen = false;
    }
  }

  function handleIframeLoad(): void {
    isLoading = false;
  }

  function toggleFullscreen(): void {
    isFullscreen = !isFullscreen;
  }
</script>

<svelte:window onmessage={handleWindowMessage} onkeydown={handleWindowKeydown} />

<section
  class="preview-pane"
  class:is-fullscreen={isFullscreen}
  data-testid="preview-pane"
  data-fullscreen={String(isFullscreen)}
>
  <header class="preview-toolbar">
    <div class="preview-toolbar-left">
      <span class="preview-url-badge">
        <span class="preview-dot" class:is-loading={isLoading} aria-hidden="true"></span>
        <span
          class="preview-entry-path mono"
          data-testid="preview-entry-path"
          title={effectiveEntry}
        >
          {effectiveEntry}
        </span>
      </span>

      {#if isLoading && entryExists && iframeSrc}
        <span class="preview-status-pill" data-testid="preview-loading">
          {$t('preview.loading')}
        </span>
      {/if}
    </div>

    <div class="preview-toolbar-actions">
      <button
        type="button"
        class="preview-action-btn touch-target"
        aria-label={$t('preview.refresh')}
        title={$t('preview.refresh')}
        data-testid="preview-refresh-btn"
        onclick={triggerRefresh}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polyline points="23 4 23 10 17 10" />
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
        </svg>
      </button>

      <button
        type="button"
        class="preview-action-btn touch-target"
        class:is-exit={isFullscreen}
        aria-label={isFullscreen
          ? $t('preview.exitFullscreen')
          : $t('preview.fullscreen')}
        aria-pressed={isFullscreen}
        title={isFullscreen
          ? $t('preview.exitFullscreen')
          : $t('preview.fullscreen')}
        data-testid="preview-fullscreen-btn"
        onclick={toggleFullscreen}
      >
        {#if isFullscreen}
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="4 14 10 14 10 20" />
            <polyline points="20 10 14 10 14 4" />
            <line x1="14" y1="10" x2="21" y2="3" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
          <span class="preview-exit-label">{$t('preview.exitFullscreen')}</span>
        {:else}
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="15 3 21 3 21 9" />
            <polyline points="9 21 3 21 3 15" />
            <line x1="21" y1="3" x2="14" y2="10" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
        {/if}
      </button>
    </div>
  </header>

  <div class="preview-stage">
    {#if entryExists && iframeSrc}
      {#key revision}
        <iframe
          class="preview-iframe"
          data-testid="preview-iframe"
          src={iframeSrc}
          title={effectiveEntry}
          onload={handleIframeLoad}
        ></iframe>
      {/key}
    {:else}
      <div class="preview-empty" data-testid="preview-empty">
        <p>{$t('preview.empty')}</p>
      </div>
    {/if}
  </div>
</section>

<style>
  .preview-pane {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    background-color: var(--bg-primary);
    overflow: hidden;
  }

  .preview-pane.is-fullscreen {
    position: fixed;
    inset: 0;
    z-index: 70;
    width: 100%;
    height: 100dvh;
  }

  .preview-toolbar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: 48px;
    padding: 4px var(--space-2);
    background-color: var(--bg-header);
    border-bottom: 1px solid var(--border-hairline);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    min-width: 0;
  }

  .preview-pane.is-fullscreen .preview-toolbar {
    padding-top: max(4px, env(safe-area-inset-top, 0px));
    padding-left: max(var(--space-2), env(safe-area-inset-left, 0px));
    padding-right: max(var(--space-2), env(safe-area-inset-right, 0px));
  }

  .preview-toolbar-left {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    flex: 1 1 auto;
    overflow: hidden;
  }

  .preview-url-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    padding: 4px 10px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
  }

  .preview-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
    background-color: var(--color-emerald-dot);
  }

  .preview-dot.is-loading {
    background-color: var(--color-amber-dot);
  }

  .preview-entry-path {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preview-status-pill {
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex-shrink: 1;
    min-width: 0;
  }

  .preview-toolbar-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
  }

  .preview-action-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 10px;
    border-radius: var(--radius-sm);
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .preview-action-btn:hover {
    background-color: var(--bg-control-hover);
  }

  .preview-action-btn.is-exit {
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    padding: 0 var(--space-3);
    max-width: 190px;
  }

  .preview-exit-label {
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .preview-stage {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }

  .preview-pane.is-fullscreen .preview-stage {
    padding-left: env(safe-area-inset-left, 0px);
    padding-right: env(safe-area-inset-right, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }

  .preview-iframe {
    width: 100%;
    height: 100%;
    flex: 1 1 auto;
    border: 0;
    display: block;
    background-color: #ffffff;
  }

  .preview-empty {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-6);
    text-align: center;
    color: var(--text-secondary);
    font-size: 0.9375rem;
  }
</style>
