<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t } from '../../core/i18n';
  import Icon from '../common/Icon.svelte';
  import { pressable } from '../common/pressable';

  interface Props {
    onClose: () => void;
    children: Snippet;
  }

  let { onClose, children }: Props = $props();

  let expanded = $state(false);
  let dragging = $state(false);
  let dragOffsetY = $state(0);

  let pointerId: number | null = null;
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocity = 0;

  const DISMISS_PX = 96;
  const TOGGLE_PX = 48;
  const FAST_FLICK = 0.5;

  function handlePointerDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button')) return;

    pointerId = event.pointerId;
    startY = event.clientY;
    lastY = event.clientY;
    lastTime = performance.now();
    velocity = 0;
    dragging = true;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent): void {
    if (pointerId === null || event.pointerId !== pointerId) return;
    const now = performance.now();
    const dt = now - lastTime;
    if (dt > 0) {
      velocity = (event.clientY - lastY) / dt;
      lastY = event.clientY;
      lastTime = now;
    }
    const dy = event.clientY - startY;
    // Allow downward drag freely, resist upward drag past full snap.
    dragOffsetY = dy < 0 ? Math.max(-56, dy * 0.45) : dy;
  }

  function handlePointerEnd(event: PointerEvent): void {
    if (pointerId === null || event.pointerId !== pointerId) return;
    const dy = dragOffsetY;
    const stale = performance.now() - lastTime > 120;
    const v = stale ? 0 : velocity;

    pointerId = null;
    dragging = false;
    dragOffsetY = 0;

    if (dy >= DISMISS_PX || v >= FAST_FLICK) {
      if (expanded && dy < DISMISS_PX * 1.4 && v < FAST_FLICK * 1.6) {
        expanded = false;
      } else {
        onClose();
      }
      return;
    }

    if (dy <= -TOGGLE_PX || v <= -FAST_FLICK) {
      expanded = true;
    } else if (dy >= TOGGLE_PX && expanded) {
      expanded = false;
    }
  }
</script>

<div
  class="output-sheet"
  class:is-expanded={expanded}
  class:is-dragging={dragging}
  style:transform={dragOffsetY !== 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : undefined}
  role="region"
  aria-label={$t('workspace.tabs.output')}
  data-testid="tab-panel-output"
  data-output-sheet="true"
  data-sheet-snap={expanded ? 'full' : 'half'}
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <header
    class="sheet-bar"
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerEnd}
    onpointercancel={handlePointerEnd}
  >
    <span class="sheet-grabber" aria-hidden="true"></span>
    <span class="sheet-title">{$t('workspace.tabs.output')}</span>
    <div class="sheet-actions">
      <button
        type="button"
        class="sheet-icon-btn touch-target"
        aria-label={expanded ? $t('preview.exitFullscreen') : $t('preview.fullscreen')}
        data-testid="output-sheet-toggle"
        use:pressable={{ mode: 'button' }}
        onclick={() => {
          expanded = !expanded;
        }}
      >
        <Icon name={expanded ? 'minimize' : 'maximize'} size={16} />
      </button>
      <button
        type="button"
        class="sheet-icon-btn touch-target"
        aria-label={$t('common.close')}
        data-testid="output-sheet-close"
        use:pressable={{ mode: 'button' }}
        onclick={onClose}
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  </header>

  <div class="sheet-content">
    {@render children()}
  </div>
</div>

<style>
  .output-sheet {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 56%;
    min-height: 200px;
    max-height: 92%;
    z-index: 30;
    display: flex;
    flex-direction: column;
    background-color: var(--bg-elevated);
    border-top: 1px solid var(--border-hairline);
    border-top-left-radius: var(--radius-md);
    border-top-right-radius: var(--radius-md);
    box-shadow: var(--surface-edge), var(--shadow-elevated);
    overflow: hidden;
    animation: output-sheet-rise 260ms var(--ease-ios);
    transition:
      transform 240ms var(--ease-ios),
      opacity 180ms var(--ease-ios);
  }

  .output-sheet.is-expanded {
    height: 92%;
  }

  .output-sheet.is-dragging {
    transition: none;
    animation: none;
  }

  .sheet-bar {
    position: relative;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: 48px;
    padding: var(--space-2) var(--space-2) var(--space-1) var(--space-4);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-hairline);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }

  .sheet-grabber {
    position: absolute;
    top: 6px;
    left: 50%;
    transform: translateX(-50%);
    width: 36px;
    height: 4px;
    border-radius: var(--radius-pill);
    background-color: var(--border-strong);
    pointer-events: none;
  }

  .sheet-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
    padding-top: var(--space-1);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sheet-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex-shrink: 0;
    padding-top: var(--space-1);
  }

  .sheet-icon-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  @media (hover: hover) {
    .sheet-icon-btn:hover {
      background-color: var(--bg-control);
      color: var(--text-primary);
    }
  }

  .sheet-content {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  @keyframes output-sheet-rise {
    from {
      opacity: 0.7;
      transform: translate3d(0, 100%, 0);
    }
    to {
      opacity: 1;
      transform: translate3d(0, 0, 0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .output-sheet {
      animation: none;
      transition: none;
    }
  }
</style>
