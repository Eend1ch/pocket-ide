<script lang="ts">
  import { t } from '../../core/i18n';

  interface Props {
    currentIndex: number;
    totalSteps: number;
    onChangeIndex: (idx: number) => void;
    onStepBack: () => void;
    onStepForward: () => void;
    onNextCall: () => void;
    onToEnd: () => void;
  }

  let {
    currentIndex,
    totalSteps,
    onChangeIndex,
    onStepBack,
    onStepForward,
    onNextCall,
    onToEnd,
  }: Props = $props();

  const maxIndex = $derived(Math.max(0, totalSteps - 1));
  const clampedIndex = $derived(
    totalSteps > 0 ? Math.max(0, Math.min(maxIndex, currentIndex)) : 0,
  );
  const counterLabel = $derived(
    $t('visualizer.stepCounter', {
      current: totalSteps > 0 ? clampedIndex + 1 : 0,
      total: totalSteps,
    }),
  );

  function handleSliderInput(event: Event): void {
    const raw = Number((event.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(raw)) {
      onChangeIndex(raw);
    }
  }
</script>

<footer class="timeline-controls" data-testid="timeline-controls">
  <div class="scrubber-row">
    <input
      type="range"
      class="trace-slider"
      min={0}
      max={maxIndex}
      step="1"
      value={clampedIndex}
      disabled={totalSteps <= 1}
      aria-label={counterLabel}
      oninput={handleSliderInput}
      data-testid="trace-slider"
    />
    <span class="step-counter mono" data-testid="trace-step-counter">
      {counterLabel}
    </span>
  </div>

  <div class="controls-row">
    <button
      type="button"
      class="timeline-btn touch-target"
      disabled={totalSteps === 0 || clampedIndex <= 0}
      onclick={onStepBack}
      data-testid="trace-step-back"
    >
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
        <polyline points="15 18 9 12 15 6" />
      </svg>
      <span class="btn-label">{$t('visualizer.stepBack')}</span>
    </button>

    <button
      type="button"
      class="timeline-btn is-primary touch-target"
      disabled={totalSteps === 0 || clampedIndex >= maxIndex}
      onclick={onStepForward}
      data-testid="trace-step-forward"
    >
      <span class="btn-label">{$t('visualizer.stepForward')}</span>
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
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </button>

    <button
      type="button"
      class="timeline-btn touch-target"
      disabled={totalSteps === 0 || clampedIndex >= maxIndex}
      onclick={onNextCall}
      data-testid="trace-next-call"
    >
      <span class="btn-label">{$t('visualizer.nextCall')}</span>
    </button>

    <button
      type="button"
      class="timeline-btn touch-target"
      disabled={totalSteps === 0 || clampedIndex >= maxIndex}
      onclick={onToEnd}
      data-testid="trace-to-end"
    >
      <span class="btn-label">{$t('visualizer.toEnd')}</span>
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <polygon points="5 4 15 12 5 20 5 4" />
        <line x1="19" y1="5" x2="19" y2="19" />
      </svg>
    </button>
  </div>
</footer>

<style>
  .timeline-controls {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px var(--space-3);
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    width: 100%;
    max-width: 100%;
    min-width: 0;
  }

  .scrubber-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-width: 0;
  }

  .trace-slider {
    flex: 1 1 auto;
    min-width: 0;
    height: var(--touch-target);
    accent-color: var(--accent);
    cursor: pointer;
    margin: 0;
  }

  .trace-slider:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }

  .step-counter {
    flex: 0 0 auto;
    padding: 4px 10px;
    border-radius: var(--radius-pill);
    background-color: var(--bg-surface-secondary);
    border: 1px solid var(--border-hairline);
    color: var(--text-secondary);
    font-size: 0.76rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .controls-row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
    min-width: 0;
  }

  .timeline-btn {
    min-width: 0;
    min-height: var(--touch-target);
    padding: 0 8px;
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.8rem;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }

  .timeline-btn:hover:not(:disabled) {
    background-color: var(--bg-control-hover);
  }

  .timeline-btn.is-primary:not(:disabled) {
    background-color: var(--accent-soft);
    border-color: rgba(10, 132, 255, 0.36);
    color: var(--accent);
  }

  .btn-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
