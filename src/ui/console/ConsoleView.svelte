<script lang="ts">
  import { tick } from 'svelte';
  import { formatExactDownloadSize } from '../../core/engines/consent';
  import type { Diagnostic, EngineInstallProgress } from '../../core/engines/types';
  import { localeStore, t } from '../../core/i18n';
  import {
    parseDiagnosticsFromText,
    parseLocationToken,
  } from '../../core/runner/diagnostics';
  import Button from '../common/Button.svelte';
  import EngineDownloadSkeleton from '../common/EngineDownloadSkeleton.svelte';
  import StdinPrompt from './StdinPrompt.svelte';

  export interface ConsoleLine {
    id: number;
    stream: 'stdout' | 'stderr' | 'info';
    text: string;
    diagnostic?: Diagnostic;
  }

  export interface NeedsEngineInfo {
    engineId: string;
    engineName: string;
    estimatedBytes: number;
  }

  interface Props {
    lines: ConsoleLine[];
    outputVersion?: number;
    droppedCount?: number;
    diagnostics?: Diagnostic[];
    running?: boolean;
    failed?: boolean;
    waitingForStdin?: boolean;
    stdinBuffer?: string;
    stdinPresets?: string[];
    installProgress?: EngineInstallProgress | null;
    needsEngine?: NeedsEngineInfo | null;
    stdinPanelOpen?: boolean;
    initialScrollTop?: number;
    onChangeStdinPanelOpen?: (open: boolean) => void;
    onScrollTopChange?: (scrollTop: number) => void;
    onRetryEngineDownload?: () => void | Promise<void>;
    onClear: () => void;
    onStop: () => void;
    onSelectDiagnostic: (diag: Diagnostic) => void;
    onChangeStdinBuffer: (next: string) => void;
    onSubmitStdinLine: (line: string) => void;
    onSendEof: () => void;
  }

  let {
    lines,
    outputVersion = 0,
    droppedCount = 0,
    diagnostics = [],
    running = false,
    failed = false,
    waitingForStdin = false,
    stdinBuffer = '',
    stdinPresets = [],
    installProgress = null,
    needsEngine = null,
    stdinPanelOpen: controlledStdinOpen,
    initialScrollTop = 0,
    onChangeStdinPanelOpen,
    onScrollTopChange,
    onRetryEngineDownload,
    onClear,
    onStop,
    onSelectDiagnostic,
    onChangeStdinBuffer,
    onSubmitStdinLine,
    onSendEof,
  }: Props = $props();

  const VIRTUALIZE_THRESHOLD = 120;
  const ESTIMATED_ROW_HEIGHT_PX = 24;
  const OVERSCAN_ROWS = 25;

  const hasError = $derived(!running && (failed || diagnostics.length > 0));
  const totalLines = $derived.by(() => {
    void outputVersion;
    return lines.length;
  });
  const virtualized = $derived(totalLines > VIRTUALIZE_THRESHOLD);

  let localStdinPanelOpen = $state(false);
  const stdinPanelOpen = $derived(controlledStdinOpen ?? localStdinPanelOpen);
  let outputEl = $state<HTMLDivElement | null>(null);
  let stickToBottom = $state(true);
  let restoredScroll = false;
  let scrollTop = $state(0);
  let viewportHeight = $state(480);
  let scrollRaf = 0;

  const visibleRange = $derived.by(() => {
    void outputVersion;
    const count = lines.length;
    if (count <= VIRTUALIZE_THRESHOLD) {
      return { start: 0, end: count, topPx: 0, bottomPx: 0 };
    }
    const start = Math.max(0, Math.floor(scrollTop / ESTIMATED_ROW_HEIGHT_PX) - OVERSCAN_ROWS);
    const end = Math.min(
      count,
      Math.ceil((scrollTop + viewportHeight) / ESTIMATED_ROW_HEIGHT_PX) + OVERSCAN_ROWS,
    );
    return {
      start,
      end,
      topPx: start * ESTIMATED_ROW_HEIGHT_PX,
      bottomPx: Math.max(0, (count - end) * ESTIMATED_ROW_HEIGHT_PX),
    };
  });

  const visibleLines = $derived.by(() => {
    void outputVersion;
    return lines.slice(visibleRange.start, visibleRange.end);
  });

  function toggleStdinPanel(): void {
    const next = !stdinPanelOpen;
    if (onChangeStdinPanelOpen) {
      onChangeStdinPanelOpen(next);
    } else {
      localStdinPanelOpen = next;
    }
  }

  const hasBufferOrPresets = $derived(
    stdinBuffer.length > 0 || stdinPresets.length > 0,
  );

  function resolveLineDiagnostic(line: ConsoleLine): Diagnostic | null {
    if (line.diagnostic) {
      return line.diagnostic;
    }
    return parseLocationToken(line.text) ?? parseDiagnosticsFromText(line.text)[0] ?? null;
  }

  function formatPresetLabel(preset: string): string {
    const singleLine = preset.replace(/\r?\n/g, ' ↵ ');
    return singleLine.length > 36 ? `${singleLine.slice(0, 35)}…` : singleLine;
  }

  function handleOutputScroll(): void {
    if (!outputEl || scrollRaf) return;
    scrollRaf = window.requestAnimationFrame(() => {
      scrollRaf = 0;
      if (!outputEl) return;
      scrollTop = outputEl.scrollTop;
      viewportHeight = outputEl.clientHeight || viewportHeight;
      onScrollTopChange?.(scrollTop);
      const distanceFromBottom =
        outputEl.scrollHeight - outputEl.scrollTop - outputEl.clientHeight;
      stickToBottom = distanceFromBottom <= 32;
    });
  }

  $effect(() => {
    if (!outputEl) return;
    viewportHeight = outputEl.clientHeight || viewportHeight;
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (outputEl) {
        viewportHeight = outputEl.clientHeight || viewportHeight;
      }
    });
    ro.observe(outputEl);
    return () => {
      ro.disconnect();
      if (scrollRaf) {
        window.cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
      }
    };
  });

  $effect(() => {
    if (outputEl && !restoredScroll) {
      restoredScroll = true;
      if (initialScrollTop > 0) {
        outputEl.scrollTop = initialScrollTop;
        scrollTop = initialScrollTop;
        const dist = outputEl.scrollHeight - outputEl.scrollTop - outputEl.clientHeight;
        stickToBottom = dist <= 32;
      }
    }
  });

  $effect(() => {
    void outputVersion;
    const _count = lines.length;
    if (_count >= 0 && stickToBottom && outputEl && restoredScroll) {
      void tick().then(() => {
        if (outputEl && stickToBottom) {
          outputEl.scrollTop = outputEl.scrollHeight;
          scrollTop = outputEl.scrollTop;
        }
      });
    }
  });
</script>

<section class="console-shell" aria-label={$t('console.title')} data-testid="console-view">
  <header class="console-topbar">
    <div class="topbar-status">
      <span
        class="status-pill"
        class:is-running={running}
        class:is-error={hasError}
        data-testid="console-status-badge"
      >
        <span class="status-dot" aria-hidden="true"></span>
        <span>
          {#if running}
            {$t('console.running')}
          {:else if hasError}
            {$t('common.error')}
          {:else}
            {$t('console.idle')}
          {/if}
        </span>
      </span>

      {#if diagnostics.length > 0}
        <button
          type="button"
          class="diag-count-pill touch-target"
          data-testid="console-diagnostics-badge"
          onclick={() => {
            const first = diagnostics[0];
            if (first) onSelectDiagnostic(first);
          }}
        >
          {$t('console.diagnosticsCount', { count: diagnostics.length })}
        </button>
      {/if}
    </div>

    <div class="topbar-actions">
      <Button
        variant={stdinPanelOpen ? 'secondary' : 'quiet'}
        testId="console-stdin-toggle"
        onclick={toggleStdinPanel}
      >
        <span>{$t('console.stdinToggle')}</span>
        {#if hasBufferOrPresets}
          <span class="stdin-dot" aria-hidden="true"></span>
        {/if}
      </Button>

      <Button
        variant="quiet"
        testId="console-clear-btn"
        onclick={onClear}
      >
        {$t('console.clear')}
      </Button>
    </div>
  </header>

  {#if installProgress}
    <EngineDownloadSkeleton progress={installProgress} />
  {/if}

  {#if needsEngine && !running && !installProgress}
    <div
      class="needs-engine-banner"
      role="status"
      data-testid="needs-engine-banner"
      data-engine-id={needsEngine.engineId}
    >
      <div class="needs-engine-copy">
        <strong class="needs-engine-title">
          {$t('consent.needsEngineTitle', { name: needsEngine.engineName })}
        </strong>
        <p class="needs-engine-desc">
          {$t('consent.needsEngineDesc', {
            name: needsEngine.engineName,
            size: formatExactDownloadSize(needsEngine.estimatedBytes, $localeStore),
          })}
        </p>
      </div>
      {#if onRetryEngineDownload}
        <Button
          variant="secondary"
          testId="needs-engine-download-btn"
          onclick={() => void onRetryEngineDownload()}
        >
          {$t('consent.needsEngineAction', { name: needsEngine.engineName })}
        </Button>
      {/if}
    </div>
  {/if}

  {#if stdinPanelOpen}
    <div class="stdin-drawer" data-testid="console-stdin-panel">
      {#if stdinPresets.length > 0}
        <div class="presets-row">
          <span class="presets-label">{$t('console.stdinPresets')}</span>
          <div class="presets-list">
            {#each stdinPresets as preset, idx (idx)}
              <button
                type="button"
                class="preset-chip touch-target mono"
                data-testid={`console-stdin-preset-${idx}`}
                onclick={() => onChangeStdinBuffer(preset)}
              >
                {formatPresetLabel(preset)}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <label class="buffer-field">
        <span class="buffer-label">{$t('console.stdinBufferLabel')}</span>
        <textarea
          class="buffer-textarea mono"
          rows={3}
          value={stdinBuffer}
          placeholder={$t('console.stdinBufferPlaceholder')}
          data-testid="console-stdin-buffer"
          oninput={(event) =>
            onChangeStdinBuffer((event.currentTarget as HTMLTextAreaElement).value)
          }
        ></textarea>
      </label>
    </div>
  {/if}

  <div
    bind:this={outputEl}
    class="console-output mono"
    role="log"
    aria-live="polite"
    data-testid="console-output"
    onscroll={handleOutputScroll}
  >
    {#if totalLines === 0 && diagnostics.length === 0}
      <div class="console-empty" data-testid="console-empty">
        <p>{running ? $t('console.running') : $t('console.empty')}</p>
      </div>
    {:else}
      {#if droppedCount > 0}
        <div class="trimmed-notice" data-testid="console-trimmed-notice">
          {$t('console.trimmedNotice', { count: droppedCount })}
        </div>
      {/if}

      {#if virtualized && visibleRange.topPx > 0}
        <div class="virtual-spacer" aria-hidden="true" style:height="{visibleRange.topPx}px"></div>
      {/if}

      {#each visibleLines as line (line.id)}
        {@const diag = resolveLineDiagnostic(line)}
        {#if diag}
          <button
            type="button"
            class="diag-line-btn stream-{line.stream} severity-{diag.severity}"
            data-testid="console-diag-link"
            onclick={() => onSelectDiagnostic(diag)}
          >
            <span class="diag-loc-badge">
              {diag.file}:{diag.line}{diag.column ? `:${diag.column}` : ''}
            </span>
            <span class="diag-line-text">{line.text}</span>
          </button>
        {:else}
          <div class="console-line stream-{line.stream}">{line.text}</div>
        {/if}
      {/each}

      {#if virtualized && visibleRange.bottomPx > 0}
        <div class="virtual-spacer" aria-hidden="true" style:height="{visibleRange.bottomPx}px"></div>
      {/if}

      {#if totalLines === 0 && diagnostics.length > 0}
        {#each diagnostics as diag, idx (idx)}
          <button
            type="button"
            class="diag-line-btn stream-stderr severity-{diag.severity}"
            data-testid="console-diag-link"
            onclick={() => onSelectDiagnostic(diag)}
          >
            <span class="diag-loc-badge">
              {diag.file}:{diag.line}{diag.column ? `:${diag.column}` : ''}
            </span>
            <span class="diag-line-text">{diag.message}</span>
          </button>
        {/each}
      {/if}
    {/if}
  </div>

  <StdinPrompt
    waiting={waitingForStdin}
    onSubmitLine={onSubmitStdinLine}
    onSendEof={onSendEof}
  />
</section>

<style>
  .console-shell {
    display: flex;
    flex-direction: column;
    height: 100%;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background-color: var(--bg-primary);
    color: var(--text-primary);
  }

  .console-topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-hairline);
    flex-shrink: 0;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    overflow-x: auto;
  }

  .topbar-status {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    flex-shrink: 0;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-secondary);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .status-pill.is-running {
    color: var(--accent);
  }

  .status-pill.is-error {
    color: var(--color-crimson);
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-pill);
    background-color: var(--color-emerald-dot);
    flex-shrink: 0;
  }

  .status-pill.is-running .status-dot {
    background-color: var(--accent);
    animation: pulse-dot 1.1s ease-in-out infinite;
  }

  .status-pill.is-error .status-dot {
    background-color: var(--color-crimson-dot);
  }

  @keyframes pulse-dot {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.35;
    }
  }

  .diag-count-pill {
    min-height: var(--touch-target);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-pill);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
  }

  .topbar-actions {
    display: inline-flex;
    align-items: center;
    gap: 0;
    flex-shrink: 0;
    min-width: 0;
  }

  .stdin-dot {
    width: 6px;
    height: 6px;
    border-radius: var(--radius-pill);
    background-color: var(--accent);
  }

  .stdin-drawer {
    padding: var(--space-3);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .presets-row {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .presets-label,
  .buffer-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
  }

  .presets-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .preset-chip {
    min-height: var(--touch-target);
    min-width: var(--touch-target);
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-xs);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (hover: hover) {
    .preset-chip:hover {
      background-color: var(--bg-control-hover);
    }
  }

  .buffer-field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .buffer-textarea {
    width: 100%;
    min-height: 76px;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
    line-height: 1.45;
    resize: vertical;
  }

  .console-output {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-sm);
    line-height: 1.5;
    -webkit-overflow-scrolling: touch;
  }

  .console-empty {
    flex: 1 1 auto;
    display: grid;
    place-items: center;
    text-align: center;
    padding: var(--space-6);
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
  }

  .trimmed-notice {
    flex-shrink: 0;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-xs);
    background-color: var(--bg-elevated);
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
  }

  .virtual-spacer {
    flex: 0 0 auto;
    width: 100%;
    pointer-events: none;
  }

  .console-line {
    flex-shrink: 0;
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: anywhere;
    padding: 2px var(--space-1);
    border-radius: var(--radius-xs);
    user-select: text;
    -webkit-user-select: text;
  }

  .console-line.stream-stdout {
    color: var(--text-primary);
  }

  .console-line.stream-stderr {
    color: var(--color-crimson);
    padding: 2px var(--space-1);
  }

  .console-line.stream-info {
    color: var(--text-secondary);
  }

  .diag-line-btn {
    flex-shrink: 0;
    width: 100%;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    border: 0;
    border-left: 2px solid var(--border-strong);
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    text-align: left;
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: anywhere;
  }

  .diag-line-btn.severity-error {
    border-left-color: var(--color-crimson);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .diag-line-btn.severity-warning {
    border-left-color: var(--color-amber);
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .diag-line-btn.severity-info {
    border-left-color: var(--accent);
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .diag-loc-badge {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .diag-line-text {
    color: var(--text-primary);
    font-size: var(--text-sm);
    line-height: 1.45;
  }

  .needs-engine-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-3);
    padding: var(--space-3);
    background-color: var(--color-amber-soft);
    border-bottom: 1px solid var(--border-hairline);
  }

  .needs-engine-copy {
    flex: 1 1 200px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .needs-engine-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .needs-engine-desc {
    margin: 0;
    font-size: var(--text-xs);
    line-height: 1.45;
    color: var(--text-secondary);
  }

  @media (prefers-reduced-motion: reduce) {
    .status-pill.is-running .status-dot {
      animation: none;
    }
  }
</style>
