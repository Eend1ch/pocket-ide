<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '../../core/i18n';
  import { summarizePerfSnapshot, type PerfSnapshot } from '../../core/perf/metrics';

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();

  let snapshot = $state<PerfSnapshot>({
    fps: 0,
    longTaskCount: 0,
    maxLongTaskMs: 0,
    lastInputDelayMs: 0,
    maxInputDelayMs: 0,
  });

  onMount(() => {
    const frameDeltas: number[] = [];
    const longTaskDurations: number[] = [];
    const inputDelays: number[] = [];

    let lastFrameTime = performance.now();
    let rafId = 0;

    const pushBounded = (arr: number[], val: number, limit: number) => {
      arr.push(val);
      if (arr.length > limit) {
        arr.shift();
      }
    };

    const tickFrame = (now: number) => {
      const delta = now - lastFrameTime;
      lastFrameTime = now;
      if (delta > 0 && delta < 1000) {
        pushBounded(frameDeltas, delta, 45);
      }
      rafId = window.requestAnimationFrame(tickFrame);
    };
    rafId = window.requestAnimationFrame(tickFrame);

    let observer: PerformanceObserver | null = null;
    try {
      if (typeof PerformanceObserver !== 'undefined') {
        observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            pushBounded(longTaskDurations, entry.duration, 30);
          }
        });
        observer.observe({ type: 'longtask', buffered: true });
      }
    } catch {
      observer = null;
    }

    const recordInput = (event: Event) => {
      if (typeof event.timeStamp === 'number' && event.timeStamp > 0) {
        const delay = Math.max(0, performance.now() - event.timeStamp);
        pushBounded(inputDelays, delay, 30);
      }
    };

    window.addEventListener('pointerdown', recordInput, { passive: true, capture: true });
    window.addEventListener('keydown', recordInput, { passive: true, capture: true });

    const intervalId = window.setInterval(() => {
      snapshot = summarizePerfSnapshot({
        frameDeltas,
        longTaskDurations,
        inputDelays,
      });
    }, 500);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearInterval(intervalId);
      observer?.disconnect();
      window.removeEventListener('pointerdown', recordInput, { capture: true });
      window.removeEventListener('keydown', recordInput, { capture: true });
    };
  });
</script>

<aside
  class="perf-hud mono"
  role="status"
  aria-live="off"
  data-testid="perf-debug-overlay"
>
  <div class="perf-header">
    <span class="perf-title">PERF</span>
    <button
      type="button"
      class="perf-close"
      aria-label={$t('common.close')}
      data-testid="perf-overlay-close"
      onclick={onClose}
    >
      ×
    </button>
  </div>
  <div class="perf-row">
    <span>{$t('perf.fps')}</span>
    <strong>{snapshot.fps}</strong>
  </div>
  <div class="perf-row">
    <span>{$t('perf.longTasks')}</span>
    <strong>{snapshot.longTaskCount} ({snapshot.maxLongTaskMs}ms)</strong>
  </div>
  <div class="perf-row">
    <span>{$t('perf.inputDelay')}</span>
    <strong>{snapshot.lastInputDelayMs}ms (max {snapshot.maxInputDelayMs}ms)</strong>
  </div>
</aside>

<style>
  .perf-hud {
    position: fixed;
    top: calc(8px + env(safe-area-inset-top, 0px));
    right: calc(8px + env(safe-area-inset-right, 0px));
    z-index: 200;
    min-width: 176px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
    color: var(--text-primary);
    font-size: 0.72rem;
    line-height: 1.35;
    display: flex;
    flex-direction: column;
    gap: 4px;
    pointer-events: auto;
  }

  .perf-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .perf-title {
    font-weight: 700;
    color: var(--accent);
    letter-spacing: 0.04em;
  }

  .perf-close {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    margin: -10px -8px -10px 0;
    padding: 0;
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    font-size: 1rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .perf-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    color: var(--text-secondary);
  }

  .perf-row strong {
    color: var(--text-primary);
    font-weight: 650;
  }
</style>
