<script lang="ts">
  import { t } from '../../core/i18n';
  import Icon from '../common/Icon.svelte';
  import { pressable } from '../common/pressable';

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
      class="timeline-btn"
      disabled={totalSteps === 0 || clampedIndex <= 0}
      onclick={onStepBack}
      use:pressable={{ mode: 'button', disabled: totalSteps === 0 || clampedIndex <= 0 }}
      data-testid="trace-step-back"
    >
      <Icon name="arrow-left" size={16} />
      <span class="btn-label">{$t('visualizer.stepBack')}</span>
    </button>

    <button
      type="button"
      class="timeline-btn is-primary"
      disabled={totalSteps === 0 || clampedIndex >= maxIndex}
      onclick={onStepForward}
      use:pressable={{ mode: 'button', disabled: totalSteps === 0 || clampedIndex >= maxIndex }}
      data-testid="trace-step-forward"
    >
      <span class="btn-label">{$t('visualizer.stepForward')}</span>
      <Icon name="arrow-right" size={16} />
    </button>

    <button
      type="button"
      class="timeline-btn"
      disabled={totalSteps === 0 || clampedIndex >= maxIndex}
      onclick={onNextCall}
      use:pressable={{ mode: 'button', disabled: totalSteps === 0 || clampedIndex >= maxIndex }}
      data-testid="trace-next-call"
    >
      <Icon name="step-call" size={16} />
      <span class="btn-label">{$t('visualizer.nextCall')}</span>
    </button>

    <button
      type="button"
      class="timeline-btn"
      disabled={totalSteps === 0 || clampedIndex >= maxIndex}
      onclick={onToEnd}
      use:pressable={{ mode: 'button', disabled: totalSteps === 0 || clampedIndex >= maxIndex }}
      data-testid="trace-to-end"
    >
      <span class="btn-label">{$t('visualizer.toEnd')}</span>
      <Icon name="step-end" size={16} />
    </button>
  </div>
</footer>

<style>
  .timeline-controls {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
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
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-pill);
    background-color: var(--bg-control);
    color: var(--text-secondary);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .controls-row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-1);
    min-width: 0;
  }

  .timeline-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 var(--space-1);
    border-radius: var(--radius-md);
    background-color: var(--bg-control);
    color: var(--text-primary);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
  }

  @media (hover: hover) and (pointer: fine) {
    .timeline-btn:hover:not(:disabled) {
      background-color: var(--bg-control-hover);
    }
  }

  .timeline-btn.is-primary:not(:disabled) {
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .timeline-btn:disabled {
    background-color: var(--bg-disabled);
    color: var(--text-disabled);
  }

  .btn-label {
    white-space: nowrap;
  }
</style>
