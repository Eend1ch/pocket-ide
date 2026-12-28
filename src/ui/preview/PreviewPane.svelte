<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t } from '../../core/i18n';
  import { buildPreviewUrl } from '../../core/preview/sw-bridge';
  import { resolveProjectPath } from '../../core/workspace/path';
  import type { Workspace } from '../../core/workspace/types';
  import Button from '../common/Button.svelte';
  import Icon from '../common/Icon.svelte';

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
  let iframeEl = $state<HTMLIFrameElement | null>(null);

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
    if (!iframeEl || event.source !== iframeEl.contentWindow) return;
    if (event.origin !== 'null' && event.origin !== window.location.origin) return;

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
      <Button
        variant="quiet"
        iconOnly
        ariaLabel={$t('preview.refresh')}
        title={$t('preview.refresh')}
        testId="preview-refresh-btn"
        onclick={triggerRefresh}
      >
        <Icon name="refresh" size={18} />
      </Button>

      <Button
        variant={isFullscreen ? 'secondary' : 'quiet'}
        iconOnly={!isFullscreen}
        ariaLabel={isFullscreen
          ? $t('preview.exitFullscreen')
          : $t('preview.fullscreen')}
        title={isFullscreen
          ? $t('preview.exitFullscreen')
          : $t('preview.fullscreen')}
        testId="preview-fullscreen-btn"
        onclick={toggleFullscreen}
      >
        {#if isFullscreen}
          <Icon name="minimize" size={18} />
          <span class="preview-exit-label">{$t('preview.exitFullscreen')}</span>
        {:else}
          <Icon name="maximize" size={18} />
        {/if}
      </Button>
    </div>
  </header>

  <div class="preview-stage">
    {#if entryExists && iframeSrc}
      {#key revision}
        <iframe
          bind:this={iframeEl}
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
    padding: var(--space-1) var(--space-2);
    background-color: var(--bg-header);
    border-bottom: 1px solid var(--border-hairline);
    min-width: 0;
  }

  .preview-pane.is-fullscreen .preview-toolbar {
    padding-top: max(var(--space-1), env(safe-area-inset-top, 0px));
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
    gap: var(--space-2);
    min-width: 0;
    max-width: 100%;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
  }

  .preview-dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    flex-shrink: 0;
    background-color: var(--color-emerald-dot);
  }

  .preview-dot.is-loading {
    background-color: var(--color-amber-dot);
  }

  .preview-entry-path {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preview-status-pill {
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex-shrink: 1;
    min-width: 0;
  }

  .preview-toolbar-actions {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    flex: 0 0 auto;
  }

  .preview-exit-label {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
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
    background-color: var(--preview-canvas);
  }

  .preview-empty {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-6);
    text-align: center;
    color: var(--text-secondary);
    font-size: var(--text-base);
  }
</style>
