<script lang="ts">
  import { tick } from 'svelte';
  import { t, type TranslationKey } from '../../core/i18n';
  import type { Step, TraceEventKind } from '../../core/trace/types';

  interface Props {
    sources: Record<string, string>;
    step: Step | null;
  }

  let { sources, step }: Props = $props();

  let codeScrollEl = $state<HTMLDivElement | null>(null);

  function resolveSourceKey(
    allSources: Record<string, string>,
    targetFile: string | undefined,
  ): string | null {
    const keys = Object.keys(allSources);
    if (keys.length === 0) return null;
    if (!targetFile) return keys[0] ?? null;

    if (Object.prototype.hasOwnProperty.call(allSources, targetFile)) {
      return targetFile;
    }

    const stripped = targetFile
      .replace(/^\/+/, '')
      .replace(/^\.\//, '')
      .replace(/^project\//, '');

    if (Object.prototype.hasOwnProperty.call(allSources, stripped)) {
      return stripped;
    }

    const matched = keys.find(
      (key) =>
        key === stripped ||
        stripped.endsWith(`/${key}`) ||
        key.endsWith(`/${stripped}`),
    );
    return matched ?? keys[0] ?? null;
  }

  function eventTranslationKey(event: TraceEventKind): TranslationKey {
    return `visualizer.event.${event}`;
  }

  const activeFileKey = $derived(resolveSourceKey(sources, step?.file));
  const displayFileName = $derived(step?.file || activeFileKey || '');
  const sourceText = $derived(
    activeFileKey !== null ? (sources[activeFileKey] ?? '') : '',
  );
  const lines = $derived(
    sourceText.length > 0 || activeFileKey !== null
      ? sourceText.replace(/\r\n/g, '\n').split('\n')
      : [],
  );

  $effect(() => {
    const activeLine = step?.line;
    const _stepIndex = step?.index;
    const _stepFile = step?.file;
    if (activeLine === undefined || !codeScrollEl) return;

    void tick().then(() => {
      if (!codeScrollEl) return;
      const lineEl = codeScrollEl.querySelector<HTMLElement>(
        `[data-line="${activeLine}"]`,
      );
      if (lineEl && typeof lineEl.scrollIntoView === 'function') {
        const reducedMotion =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        lineEl.scrollIntoView({
          block: 'center',
          behavior: reducedMotion ? 'auto' : 'smooth',
        });
      }
    });
  });
</script>

<section class="code-trace-pane" data-testid="code-trace-pane">
  <header class="trace-code-header">
    <span
      class="file-badge mono"
      data-testid="trace-file-badge"
      title={displayFileName}
    >
      {displayFileName}
    </span>

    {#if step}
      <span
        class="event-pill"
        class:is-call={step.event === 'call'}
        class:is-return={step.event === 'return'}
        class:is-exception={step.event === 'exception'}
        data-testid="trace-event-pill"
      >
        {$t(eventTranslationKey(step.event))}
      </span>
    {/if}
  </header>

  {#if step?.exception}
    <div
      class="exception-banner"
      role="alert"
      data-testid="trace-exception-banner"
    >
      <span class="exception-prefix">{$t('visualizer.exceptionPrefix')}:</span>
      <span class="exception-text mono">
        {step.exception.type}{step.exception.message
          ? `: ${step.exception.message}`
          : ''}
      </span>
    </div>
  {/if}

  <div bind:this={codeScrollEl} class="code-scroll">
    <div class="code-lines mono">
      {#each lines as lineText, idx (idx)}
        {@const lineNo = idx + 1}
        {@const isActive = step !== null && lineNo === step.line}
        <div
          class="code-line-row"
          class:is-active={isActive}
          class:is-exception={isActive && step?.event === 'exception'}
          data-testid={isActive ? 'trace-active-line' : undefined}
          data-line={lineNo}
          aria-current={isActive ? 'step' : undefined}
        >
          <span class="line-gutter">
            <span class="exec-marker" aria-hidden="true">
              {isActive ? '▶' : ''}
            </span>
            <span class="line-number">{lineNo}</span>
          </span>
          <span class="line-content">{lineText.length > 0 ? lineText : ' '}</span>
        </div>
      {/each}
    </div>
  </div>
</section>

<style>
  .code-trace-pane {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    height: 100%;
    min-height: 0;
    min-width: 0;
    width: 100%;
    max-width: 100%;
    background-color: var(--bg-primary);
    color: var(--text-primary);
    overflow: hidden;
  }

  .trace-code-header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 8px var(--space-3);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-hairline);
    min-width: 0;
  }

  .file-badge {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    padding: 3px 10px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .event-pill {
    flex-shrink: 0;
    padding: 3px 9px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--text-secondary);
    font-size: 0.74rem;
    font-weight: 650;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .event-pill.is-call {
    background-color: var(--color-emerald-soft);
    border-color: rgba(48, 209, 88, 0.35);
    color: var(--color-emerald);
  }

  .event-pill.is-return {
    background-color: var(--accent-soft);
    border-color: rgba(10, 132, 255, 0.35);
    color: var(--accent);
  }

  .event-pill.is-exception {
    background-color: var(--color-crimson-soft);
    border-color: rgba(255, 69, 58, 0.38);
    color: var(--color-crimson);
  }

  .exception-banner {
    flex: 0 0 auto;
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px var(--space-3);
    background-color: var(--color-crimson-soft);
    border-bottom: 1px solid rgba(255, 69, 58, 0.32);
    color: var(--color-crimson);
    font-size: 0.82rem;
    line-height: 1.4;
  }

  .exception-prefix {
    font-weight: 700;
    flex-shrink: 0;
  }

  .exception-text {
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .code-scroll {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    overflow: auto;
    -webkit-overflow-scrolling: touch;
    padding: var(--space-2) 0;
  }

  .code-lines {
    display: flex;
    flex-direction: column;
    min-width: 100%;
    width: max-content;
    font-size: 0.84rem;
    line-height: 1.55;
  }

  .code-line-row {
    display: flex;
    align-items: stretch;
    padding: 2px var(--space-3) 2px 0;
    border-left: 3px solid transparent;
    transition: background-color var(--duration-fast) var(--ease-ios);
  }

  .code-line-row.is-active {
    background-color: var(--accent-soft);
    border-left-color: var(--accent);
  }

  .code-line-row.is-active.is-exception {
    background-color: var(--color-crimson-soft);
    border-left-color: var(--color-crimson);
  }

  .line-gutter {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    min-width: 52px;
    padding: 0 10px 0 8px;
    color: var(--text-muted);
    user-select: none;
    -webkit-user-select: none;
    font-variant-numeric: tabular-nums;
  }

  .code-line-row.is-active .line-gutter {
    color: var(--accent);
    font-weight: 700;
  }

  .code-line-row.is-active.is-exception .line-gutter {
    color: var(--color-crimson);
  }

  .exec-marker {
    width: 12px;
    font-size: 0.68rem;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .line-number {
    text-align: right;
  }

  .line-content {
    flex: 1 1 auto;
    white-space: pre;
    color: var(--text-primary);
    user-select: text;
    -webkit-user-select: text;
  }

  .code-line-row.is-active .line-content {
    font-weight: 550;
  }
</style>
