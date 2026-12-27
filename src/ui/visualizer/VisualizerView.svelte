<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { formatExactDownloadSize } from '../../core/engines/consent';
  import type { EngineInstallProgress } from '../../core/engines/types';
  import { localeStore, t } from '../../core/i18n';
  import type { ProjectLang } from '../../core/projects/types';
  import { findNextCallStep } from '../../core/trace/diff';
  import type { Trace } from '../../core/trace/types';
  import type { NeedsEngineInfo } from '../console/ConsoleView.svelte';
  import EngineDownloadSkeleton from '../common/EngineDownloadSkeleton.svelte';
  import CodeTracePane from './CodeTracePane.svelte';
  import MemoryDiagram from './MemoryDiagram.svelte';
  import TimelineControls from './TimelineControls.svelte';

  type VisualizerPane = 'code' | 'memory';

  interface Props {
    lang: ProjectLang;
    trace: Trace | null;
    tracing?: boolean;
    installProgress?: EngineInstallProgress | null;
    needsEngine?: NeedsEngineInfo | null;
    engineName?: string;
    error?: string | null;
    activePane?: VisualizerPane;
    currentIndex?: number;
    onChangePane?: (pane: VisualizerPane) => void;
    onChangeIndex?: (idx: number) => void;
    onStartTrace: () => void | Promise<void>;
    onRetryEngineDownload?: () => void | Promise<void>;
  }

  let {
    lang,
    trace,
    tracing = false,
    installProgress = null,
    needsEngine = null,
    engineName,
    error = null,
    activePane: controlledPane,
    currentIndex: controlledIndex,
    onChangePane,
    onChangeIndex,
    onStartTrace,
    onRetryEngineDownload,
  }: Props = $props();

  const SIDE_BY_SIDE_BREAKPOINT = 700;

  let rootEl = $state<HTMLElement | null>(null);
  let containerWidth = $state(
    typeof window !== 'undefined' ? window.innerWidth : 390,
  );
  let localActivePane = $state<VisualizerPane>('code');
  let localCurrentIndex = $state(0);

  const activePane = $derived<VisualizerPane>(controlledPane ?? localActivePane);
  const currentIndex = $derived<number>(controlledIndex ?? localCurrentIndex);

  let lastTrace: Trace | null | undefined = undefined;
  let resizeObserver: ResizeObserver | null = null;
  let touchStartX: number | null = null;
  let touchStartY: number | null = null;

  function setActivePane(next: VisualizerPane): void {
    if (onChangePane) {
      onChangePane(next);
    } else {
      localActivePane = next;
    }
  }

  function setCurrentIndex(next: number): void {
    if (onChangeIndex) {
      onChangeIndex(next);
    } else {
      localCurrentIndex = next;
    }
  }

  const isSideBySide = $derived(containerWidth >= SIDE_BY_SIDE_BREAKPOINT);
  const steps = $derived(trace?.steps ?? []);
  const totalSteps = $derived(steps.length);
  const safeIndex = $derived(
    totalSteps > 0 ? Math.max(0, Math.min(totalSteps - 1, currentIndex)) : 0,
  );
  const currentStep = $derived(
    totalSteps > 0 ? (steps[safeIndex] ?? null) : null,
  );
  const prevStep = $derived(
    safeIndex > 0 ? (steps[safeIndex - 1] ?? null) : null,
  );
  const effectiveError = $derived(error || trace?.error || null);
  const showLimitBanner = $derived(
    Boolean(trace?.truncated && trace.truncationReason !== 'error'),
  );
  const traceButtonLabel = $derived(
    tracing
      ? $t('visualizer.tracing')
      : trace
        ? $t('visualizer.retraceBtn')
        : $t('visualizer.traceBtn'),
  );

  $effect(() => {
    if (lastTrace === undefined) {
      lastTrace = trace;
      return;
    }
    if (trace !== lastTrace) {
      lastTrace = trace;
      setCurrentIndex(0);
    }
  });

  function updateWidth(): void {
    if (rootEl && rootEl.clientWidth > 0) {
      containerWidth = rootEl.clientWidth;
    } else if (typeof window !== 'undefined') {
      containerWidth = window.innerWidth;
    }
  }

  onMount(() => {
    updateWidth();

    if (rootEl && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        const width = entry ? entry.contentRect.width : (rootEl?.clientWidth ?? 0);
        if (width > 0) {
          containerWidth = width;
        }
      });
      resizeObserver.observe(rootEl);
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', updateWidth);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', updateWidth);
      }
    };
  });

  onDestroy(() => {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  });

  function handleChangeIndex(idx: number): void {
    if (totalSteps === 0) return;
    setCurrentIndex(Math.max(0, Math.min(totalSteps - 1, Math.round(idx))));
  }

  function handleStepBack(): void {
    if (safeIndex > 0) {
      setCurrentIndex(safeIndex - 1);
    }
  }

  function handleStepForward(): void {
    if (safeIndex < totalSteps - 1) {
      setCurrentIndex(safeIndex + 1);
    }
  }

  function handleNextCall(): void {
    if (totalSteps === 0) return;
    const nextIdx = findNextCallStep(steps, safeIndex);
    if (nextIdx >= 0 && nextIdx < totalSteps) {
      setCurrentIndex(nextIdx);
    }
  }

  function handleToEnd(): void {
    if (totalSteps > 0) {
      setCurrentIndex(totalSteps - 1);
    }
  }

  function handleTouchStart(event: TouchEvent): void {
    if (isSideBySide) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input[type="range"]')) {
      touchStartX = null;
      touchStartY = null;
      return;
    }
    const touch = event.touches[0] ?? event.changedTouches[0];
    if (!touch) return;
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
  }

  function handleTouchEnd(event: TouchEvent): void {
    if (isSideBySide || touchStartX === null || touchStartY === null) {
      touchStartX = null;
      touchStartY = null;
      return;
    }
    const touch = event.changedTouches[0] ?? event.touches[0];
    if (!touch) {
      touchStartX = null;
      touchStartY = null;
      return;
    }

    const dx = touch.clientX - touchStartX;
    const dy = touch.clientY - touchStartY;
    touchStartX = null;
    touchStartY = null;

    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      setActivePane(dx < 0 ? 'memory' : 'code');
    }
  }
</script>

<section
  bind:this={rootEl}
  class="visualizer-view"
  data-testid="visualizer-view"
  data-layout={isSideBySide ? 'side-by-side' : 'tabbed'}
  aria-label={$t('visualizer.title')}
>
  <header class="visualizer-header">
    <div class="header-left">
      {#if !isSideBySide}
        <div
          class="pane-switcher"
          role="group"
          aria-label={$t('visualizer.title')}
        >
          <button
            type="button"
            class="pane-toggle-btn touch-target"
            class:is-active={activePane === 'code'}
            aria-pressed={activePane === 'code'}
            data-testid="visualizer-pane-code"
            onclick={() => setActivePane('code')}
          >
            {$t('visualizer.pane.code')}
          </button>
          <button
            type="button"
            class="pane-toggle-btn touch-target"
            class:is-active={activePane === 'memory'}
            aria-pressed={activePane === 'memory'}
            data-testid="visualizer-pane-memory"
            onclick={() => setActivePane('memory')}
          >
            {$t('visualizer.pane.memory')}
          </button>
        </div>
      {:else}
        <h2 class="visualizer-title">{$t('visualizer.title')}</h2>
      {/if}
    </div>

    <div class="header-actions">
      <button
        type="button"
        class="trace-btn touch-target"
        class:is-tracing={tracing}
        disabled={tracing || lang !== 'python'}
        data-testid="visualizer-trace-btn"
        onclick={() => void onStartTrace()}
      >
        {#if tracing}
          <span class="trace-spinner" aria-hidden="true"></span>
        {:else}
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M3 12h6m6 0h6" />
          </svg>
        {/if}
        <span>{traceButtonLabel}</span>
      </button>
    </div>
  </header>

  {#if installProgress}
    <div class="install-wrap" data-engine={engineName || undefined}>
      <EngineDownloadSkeleton progress={installProgress} />
    </div>
  {/if}

  {#if needsEngine && !tracing && !installProgress}
    <div
      class="visualizer-banner is-warning needs-engine-row"
      role="status"
      data-testid="needs-engine-banner"
      data-engine-id={needsEngine.engineId}
    >
      <div class="needs-engine-text">
        <strong>
          {$t('consent.needsEngineTitle', { name: needsEngine.engineName })}
        </strong>
        <span>
          {$t('consent.needsEngineDesc', {
            name: needsEngine.engineName,
            size: formatExactDownloadSize(needsEngine.estimatedBytes, $localeStore),
          })}
        </span>
      </div>
      {#if onRetryEngineDownload}
        <button
          type="button"
          class="trace-btn touch-target"
          data-testid="needs-engine-download-btn"
          onclick={() => void onRetryEngineDownload()}
        >
          {$t('consent.needsEngineAction', { name: needsEngine.engineName })}
        </button>
      {/if}
    </div>
  {/if}

  {#if showLimitBanner && trace}
    <div
      class="visualizer-banner is-warning"
      role="status"
      data-testid="trace-limit-banner"
    >
      <span>{$t('visualizer.limitWarning', { limit: trace.limit })}</span>
    </div>
  {/if}

  {#if effectiveError}
    <div
      class="visualizer-banner is-error"
      role="alert"
      data-testid="visualizer-error-banner"
    >
      <span>{effectiveError}</span>
    </div>
  {/if}

  {#if lang !== 'python'}
    <div class="visualizer-empty" data-testid="visualizer-unsupported">
      <div class="empty-icon" aria-hidden="true">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M7 8h4M7 12h10M7 16h6" />
        </svg>
      </div>
      <h3 class="empty-title">{$t('visualizer.unsupportedTitle')}</h3>
      <p class="empty-desc">{$t('visualizer.unsupportedDesc')}</p>
    </div>
  {:else if !trace}
    <div class="visualizer-empty" data-testid="visualizer-empty">
      <div class="empty-icon is-accent" aria-hidden="true">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="6" cy="6" r="3" />
          <circle cx="18" cy="6" r="3" />
          <circle cx="18" cy="18" r="3" />
          <path d="M8.5 7.5L15.5 16.5M9 6h6" />
        </svg>
      </div>
      <h3 class="empty-title">{$t('visualizer.emptyTitle')}</h3>
      <p class="empty-desc">{$t('visualizer.emptyDesc')}</p>
      <button
        type="button"
        class="empty-cta touch-target"
        disabled={tracing}
        data-testid="visualizer-empty-trace-btn"
        onclick={() => void onStartTrace()}
      >
        {traceButtonLabel}
      </button>
    </div>
  {:else}
    <div
      class="visualizer-stage"
      role="region"
      aria-label={$t('visualizer.title')}
      ontouchstart={handleTouchStart}
      ontouchend={handleTouchEnd}
    >
      {#if isSideBySide}
        <div class="stage-side-by-side">
          <div class="pane-wrap is-code" data-testid="visualizer-code-pane-wrap">
            <CodeTracePane sources={trace.sources} step={currentStep} />
          </div>
          <div
            class="pane-wrap is-memory"
            data-testid="visualizer-memory-pane-wrap"
          >
            <MemoryDiagram step={currentStep} prevStep={prevStep} />
          </div>
        </div>
      {:else}
        <div class="stage-tabbed">
          {#if activePane === 'code'}
            <div
              class="pane-wrap is-code"
              data-testid="visualizer-code-pane-wrap"
            >
              <CodeTracePane sources={trace.sources} step={currentStep} />
            </div>
          {:else}
            <div
              class="pane-wrap is-memory"
              data-testid="visualizer-memory-pane-wrap"
            >
              <MemoryDiagram step={currentStep} prevStep={prevStep} />
            </div>
          {/if}
        </div>
      {/if}
    </div>

    <TimelineControls
      currentIndex={safeIndex}
      {totalSteps}
      onChangeIndex={handleChangeIndex}
      onStepBack={handleStepBack}
      onStepForward={handleStepForward}
      onNextCall={handleNextCall}
      onToEnd={handleToEnd}
    />
  {/if}
</section>

<style>
  .visualizer-view {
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

  .visualizer-header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 6px var(--space-3);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-hairline);
    min-width: 0;
  }

  .header-left {
    display: flex;
    align-items: center;
    min-width: 0;
    flex: 1 1 auto;
  }

  .visualizer-title {
    font-size: 0.92rem;
    font-weight: 650;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pane-switcher {
    display: inline-grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 2px;
    border-radius: var(--radius-md);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    gap: 2px;
    min-width: 0;
    max-width: 100%;
  }

  .pane-toggle-btn {
    min-height: var(--touch-target);
    min-width: 68px;
    padding: 0 12px;
    border-radius: 9px;
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pane-toggle-btn.is-active {
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    box-shadow: var(--shadow-segment);
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: 0 0 auto;
  }

  .trace-btn {
    min-height: var(--touch-target);
    padding: 0 var(--space-3);
    border-radius: var(--radius-pill);
    background-color: var(--accent);
    color: var(--accent-fg);
    font-size: 0.84rem;
    font-weight: 650;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    white-space: nowrap;
  }

  .trace-btn:hover:not(:disabled) {
    filter: brightness(1.08);
  }

  .trace-btn.is-tracing {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .trace-spinner {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid currentColor;
    border-top-color: transparent;
    animation: trace-spin 0.8s linear infinite;
  }

  @keyframes trace-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .install-wrap {
    flex-shrink: 0;
  }

  .visualizer-banner {
    flex: 0 0 auto;
    padding: 8px var(--space-3);
    font-size: 0.82rem;
    line-height: 1.4;
    border-bottom: 1px solid var(--border-hairline);
    overflow-wrap: anywhere;
  }

  .visualizer-banner.is-warning {
    background-color: var(--color-amber-soft);
    color: var(--color-amber);
  }

  .visualizer-banner.is-error {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .needs-engine-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .needs-engine-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 200px;
    min-width: 0;
  }

  .visualizer-empty {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: var(--space-3);
    padding: var(--space-6);
    min-height: 0;
  }

  .empty-icon {
    width: 52px;
    height: 52px;
    border-radius: var(--radius-lg);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .empty-icon.is-accent {
    background-color: var(--accent-soft);
    border-color: var(--accent-border);
    color: var(--accent);
  }

  .empty-title {
    font-size: 1rem;
    font-weight: 650;
    color: var(--text-primary);
  }

  .empty-desc {
    max-width: 360px;
    font-size: 0.875rem;
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .empty-cta {
    min-height: var(--touch-target);
    padding: 0 var(--space-4);
    border-radius: var(--radius-pill);
    background-color: var(--accent);
    color: var(--accent-fg);
    font-size: 0.875rem;
    font-weight: 650;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .visualizer-stage {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    width: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .stage-side-by-side {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    width: 100%;
    display: grid;
    grid-template-columns: minmax(260px, 0.92fr) minmax(320px, 1.25fr);
    overflow: hidden;
  }

  .stage-tabbed {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    width: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .pane-wrap {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .stage-side-by-side .pane-wrap.is-code {
    border-right: 1px solid var(--border-hairline);
  }
</style>
