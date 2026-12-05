<script lang="ts">
  import { tick } from 'svelte';
  import type { Diagnostic, EngineInstallProgress } from '../../core/engines/types';
  import { isTranslationKey, t } from '../../core/i18n';
  import {
    parseDiagnosticsFromText,
    parseLocationToken,
  } from '../../core/runner/diagnostics';

  export interface ConsoleLine {
    id: number;
    stream: 'stdout' | 'stderr' | 'info';
    text: string;
    diagnostic?: Diagnostic;
  }

  interface Props {
    lines: ConsoleLine[];
    diagnostics?: Diagnostic[];
    running?: boolean;
    waitingForStdin?: boolean;
    stdinBuffer?: string;
    stdinPresets?: string[];
    installProgress?: EngineInstallProgress | null;
    onClear: () => void;
    onStop: () => void;
    onSelectDiagnostic: (diag: Diagnostic) => void;
    onChangeStdinBuffer: (next: string) => void;
    onSubmitStdinLine: (line: string) => void;
    onSendEof: () => void;
  }

  let {
    lines,
    diagnostics = [],
    running = false,
    waitingForStdin = false,
    stdinBuffer = '',
    stdinPresets = [],
    installProgress = null,
    onClear,
    onStop,
    onSelectDiagnostic,
    onChangeStdinBuffer,
    onSubmitStdinLine,
    onSendEof,
  }: Props = $props();

  let stdinPanelOpen = $state(false);
  let stdinLineDraft = $state('');
  let outputEl = $state<HTMLDivElement | null>(null);
  let stickToBottom = $state(true);

  const installEngineName = $derived.by(() => {
    if (!installProgress) return '';
    const candidateKey = `engine.${installProgress.engineId}.name`;
    return isTranslationKey(candidateKey)
      ? $t(candidateKey)
      : installProgress.engineId;
  });

  const installPercent = $derived.by(() => {
    if (!installProgress || installProgress.totalBytes <= 0) {
      return 0;
    }
    const pct = (installProgress.loadedBytes / installProgress.totalBytes) * 100;
    return Math.max(0, Math.min(100, Math.round(pct)));
  });

  const installLoadedMb = $derived.by(() => {
    if (!installProgress) return '0.0';
    return (installProgress.loadedBytes / (1024 * 1024)).toFixed(1);
  });

  const installTotalMb = $derived.by(() => {
    if (!installProgress) return '0.0';
    return (installProgress.totalBytes / (1024 * 1024)).toFixed(1);
  });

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
    if (!outputEl) return;
    const distanceFromBottom =
      outputEl.scrollHeight - outputEl.scrollTop - outputEl.clientHeight;
    stickToBottom = distanceFromBottom <= 32;
  }

  $effect(() => {
    const _count = lines.length;
    if (_count >= 0 && stickToBottom && outputEl) {
      void tick().then(() => {
        if (outputEl && stickToBottom) {
          outputEl.scrollTop = outputEl.scrollHeight;
        }
      });
    }
  });

  function handleStdinSubmit(event: SubmitEvent): void {
    event.preventDefault();
    const submitted = stdinLineDraft;
    stdinLineDraft = '';
    onSubmitStdinLine(submitted);
  }
</script>

<section class="console-shell" aria-label={$t('console.title')} data-testid="console-view">
  <header class="console-topbar">
    <div class="topbar-status">
      <span
        class="status-pill"
        class:is-running={running}
        data-testid="console-status-badge"
      >
        <span class="status-dot" aria-hidden="true"></span>
        <span>{running ? $t('console.running') : $t('console.idle')}</span>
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
      <button
        type="button"
        class="toolbar-btn touch-target"
        class:is-active={stdinPanelOpen}
        class:has-indicator={hasBufferOrPresets}
        aria-expanded={stdinPanelOpen}
        data-testid="console-stdin-toggle"
        onclick={() => {
          stdinPanelOpen = !stdinPanelOpen;
        }}
      >
        {$t('console.stdinToggle')}
      </button>

      {#if running}
        <button
          type="button"
          class="toolbar-btn stop-btn touch-target"
          data-testid="console-stop-btn"
          onclick={onStop}
        >
          {$t('workspace.stop')}
        </button>
      {/if}

      <button
        type="button"
        class="toolbar-btn touch-target"
        data-testid="console-clear-btn"
        onclick={onClear}
      >
        {$t('console.clear')}
      </button>
    </div>
  </header>

  {#if installProgress}
    <div
      class="install-banner"
      role="status"
      aria-live="polite"
      data-testid="engine-install-banner"
    >
      <div class="install-banner-row">
        <span class="install-title">
          {installProgress.totalBytes > 0
            ? $t('engine.downloading', { name: installEngineName })
            : $t('engine.installing', { name: installEngineName })}
        </span>
        <span class="install-mb mono">
          {$t('engine.progressMb', {
            loaded: installLoadedMb,
            total: installTotalMb,
          })}
        </span>
      </div>
      <div
        class="install-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={installPercent}
      >
        <div class="install-fill" style:width={`${installPercent}%`}></div>
      </div>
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
    {#if lines.length === 0 && diagnostics.length === 0}
      <div class="console-empty" data-testid="console-empty">
        <p>{$t('console.empty')}</p>
      </div>
    {:else}
      {#each lines as line (line.id)}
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

      {#if lines.length === 0 && diagnostics.length > 0}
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

  <div
    class="stdin-prompt-bar"
    class:is-waiting={waitingForStdin}
    data-testid="stdin-prompt-bar"
  >
    {#if waitingForStdin}
      <div class="stdin-waiting-hint" data-testid="stdin-waiting-hint">
        <span class="waiting-dot" aria-hidden="true"></span>
        <span>{$t('console.stdinWaiting')}</span>
      </div>
    {/if}

    <form class="stdin-form" onsubmit={handleStdinSubmit}>
      <input
        type="text"
        class="stdin-input mono"
        bind:value={stdinLineDraft}
        placeholder={$t('console.stdinPromptPlaceholder')}
        aria-label={$t('console.stdinPromptPlaceholder')}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        data-testid="stdin-input"
      />

      <button
        type="submit"
        class="stdin-action-btn primary touch-target"
        data-testid="stdin-send-btn"
      >
        {$t('console.stdinSend')}
      </button>

      <button
        type="button"
        class="stdin-action-btn touch-target"
        data-testid="stdin-eof-btn"
        onclick={onSendEof}
      >
        {$t('console.stdinEof')}
      </button>
    </form>
  </div>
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
    flex-wrap: wrap;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-hairline);
    flex-shrink: 0;
  }

  .topbar-status {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    flex-wrap: wrap;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 0 10px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    color: var(--text-secondary);
    font-size: 0.78rem;
    font-weight: 600;
  }

  .status-pill.is-running {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background-color: var(--color-emerald-dot);
    flex-shrink: 0;
  }

  .status-pill.is-running .status-dot {
    background-color: var(--accent);
    animation: pulse-dot 1.1s ease-in-out infinite;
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
    min-width: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-pill);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    font-size: 0.8125rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
  }

  .topbar-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .toolbar-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.84rem;
    font-weight: 550;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    position: relative;
  }

  .toolbar-btn:hover {
    background-color: var(--bg-control-hover);
  }

  .toolbar-btn.is-active {
    background-color: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }

  .toolbar-btn.has-indicator::after {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: var(--accent);
    margin-left: 6px;
  }

  .toolbar-btn.stop-btn {
    background-color: var(--color-crimson-soft);
    border-color: var(--color-crimson);
    color: var(--color-crimson);
    font-weight: 650;
  }

  .install-banner {
    padding: var(--space-2) var(--space-3);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }

  .install-banner-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    font-size: 0.82rem;
  }

  .install-title {
    color: var(--text-primary);
    font-weight: 550;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .install-mb {
    color: var(--text-secondary);
    flex-shrink: 0;
    font-size: 0.78rem;
  }

  .install-track {
    width: 100%;
    height: 5px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    overflow: hidden;
  }

  .install-fill {
    height: 100%;
    background-color: var(--accent);
    border-radius: var(--radius-pill);
    transition: width var(--duration-fast) var(--ease-ios);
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
    gap: 6px;
  }

  .presets-label,
  .buffer-label {
    font-size: 0.78rem;
    font-weight: 600;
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
    border-radius: var(--radius-sm);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.8rem;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preset-chip:hover {
    background-color: var(--bg-control-hover);
    border-color: var(--border-strong);
  }

  .buffer-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .buffer-textarea {
    width: 100%;
    min-height: 76px;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: 16px;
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
    gap: 4px;
    font-size: 0.875rem;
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
    font-size: 0.92rem;
  }

  .console-line {
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: anywhere;
    padding: 2px 4px;
    border-radius: 4px;
    user-select: text;
    -webkit-user-select: text;
  }

  .console-line.stream-stdout {
    color: var(--text-primary);
  }

  .console-line.stream-stderr {
    color: var(--color-crimson);
    background-color: var(--color-crimson-soft);
    padding: 4px 8px;
  }

  .console-line.stream-info {
    color: var(--text-secondary);
  }

  .diag-line-btn {
    width: 100%;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    text-align: left;
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: anywhere;
  }

  .diag-line-btn.severity-error {
    border-color: rgba(255, 69, 58, 0.36);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .diag-line-btn.severity-warning {
    border-color: rgba(255, 159, 10, 0.36);
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .diag-line-btn.severity-info {
    border-color: var(--border-hairline);
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .diag-line-btn:hover {
    filter: brightness(1.06);
  }

  .diag-loc-badge {
    font-size: 0.78rem;
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .diag-line-text {
    color: var(--text-primary);
    font-size: 0.84rem;
    line-height: 1.45;
  }

  .stdin-prompt-bar {
    flex-shrink: 0;
    padding: var(--space-2) var(--space-3);
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .stdin-prompt-bar.is-waiting {
    border-top-color: var(--color-amber);
    background-color: var(--color-amber-soft);
  }

  .stdin-waiting-hint {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--color-amber);
  }

  .waiting-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background-color: var(--color-amber-dot);
  }

  .stdin-form {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-width: 0;
  }

  .stdin-input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: 16px;
  }

  .stdin-input:focus {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .stdin-action-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.84rem;
    font-weight: 600;
    flex-shrink: 0;
  }

  .stdin-action-btn:hover {
    background-color: var(--bg-control-hover);
  }

  .stdin-action-btn.primary {
    background-color: var(--accent);
    border-color: var(--accent);
    color: #ffffff;
  }
</style>
