<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { t } from '../../core/i18n';
  import Icon from './Icon.svelte';
  import { getLastPointerOrigin, pressable } from './pressable';

  interface Props {
    open: boolean;
    title: string;
    variant?: 'dialog' | 'sheet';
    maxWidth?: string;
    showCloseButton?: boolean;
    hasUnsavedChanges?: boolean;
    testId?: string;
    onClose: () => void;
    headerLeft?: Snippet;
    headerExtra?: Snippet;
    footer?: Snippet;
    children: Snippet;
  }

  let {
    open,
    title,
    variant = 'sheet',
    maxWidth = '540px',
    showCloseButton = true,
    hasUnsavedChanges = false,
    testId,
    onClose,
    headerLeft,
    headerExtra,
    footer,
    children,
  }: Props = $props();

  const titleId = `modal-title-${Math.random().toString(36).slice(2, 9)}`;

  let panelEl = $state<HTMLDivElement | null>(null);
  let bodyEl = $state<HTMLDivElement | null>(null);
  let previouslyFocused: HTMLElement | null = null;
  let wasOpen = false;

  // Sheet drag-to-dismiss state (Decision 10)
  let dragging = $state(false);
  let entering = $state(false);
  let dialogOrigin = $state<string | null>(null);
  let dragOffsetY = $state(0);
  let dragPointerId: number | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartTime = 0;
  let lastMoveY = 0;
  let lastMoveTime = 0;
  let recentVelocity = 0;
  let dragStartedFromHeader = false;
  let dragAxisLocked: 'none' | 'y' | 'cancel' = 'none';

  const DISMISS_DISTANCE_PX = 96;
  const DISMISS_VELOCITY = 0.55;

  function getFocusable(root: HTMLElement): HTMLElement[] {
    return Array.from(
      root.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
  }

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      entering = true;
      dragOffsetY = 0;
      dragging = false;
      const pointerOrigin = variant === 'dialog' ? getLastPointerOrigin(800) : null;
      dialogOrigin = null;
      previouslyFocused =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      void tick().then(() => {
        if (!panelEl) return;
        if (pointerOrigin && variant === 'dialog') {
          const rect = panelEl.getBoundingClientRect();
          const ox = Math.max(0, Math.min(rect.width, pointerOrigin.x - rect.left));
          const oy = Math.max(0, Math.min(rect.height, pointerOrigin.y - rect.top));
          dialogOrigin = `${Math.round(ox)}px ${Math.round(oy)}px`;
        }
        const active = document.activeElement;
        if (active && panelEl.contains(active)) return;
        const focusables = getFocusable(panelEl);
        if (focusables[0]) {
          focusables[0].focus({ preventScroll: true });
        } else {
          panelEl.focus({ preventScroll: true });
        }
      });
    } else if (!open && wasOpen) {
      wasOpen = false;
      entering = false;
      dialogOrigin = null;
      dragOffsetY = 0;
      dragging = false;
      const toRestore = previouslyFocused;
      previouslyFocused = null;
      if (toRestore && typeof document !== 'undefined' && document.contains(toRestore)) {
        toRestore.focus({ preventScroll: true });
      }
    }
  });

  function handleKeydown(event: KeyboardEvent): void {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'Tab' && panelEl) {
      const focusables = getFocusable(panelEl);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (!active || active === first || !panelEl.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !panelEl.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  function handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  function canStartDrag(target: EventTarget | null, fromHeader: boolean): boolean {
    if (variant !== 'sheet') return false;
    if (target instanceof HTMLElement) {
      if (
        target.closest(
          'input, textarea, select, [contenteditable="true"], .no-sheet-drag',
        )
      ) {
        return false;
      }
      if (fromHeader && target.closest('button')) {
        return false;
      }
    }
    if (fromHeader) return true;
    return !bodyEl || bodyEl.scrollTop <= 0;
  }

  function handlePointerDown(event: PointerEvent, fromHeader: boolean): void {
    if (variant !== 'sheet') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!canStartDrag(event.target, fromHeader)) return;

    const now = performance.now();
    dragPointerId = event.pointerId;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragStartTime = now;
    lastMoveY = event.clientY;
    lastMoveTime = now;
    recentVelocity = 0;
    dragStartedFromHeader = fromHeader;
    dragAxisLocked = fromHeader ? 'y' : 'none';
  }

  function handlePointerMove(event: PointerEvent): void {
    if (dragPointerId === null || dragPointerId !== event.pointerId || dragAxisLocked === 'cancel') {
      return;
    }
    const dx = event.clientX - dragStartX;
    const dy = event.clientY - dragStartY;

    if (dragAxisLocked === 'none') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dx) > Math.abs(dy) || dy < 0) {
        dragAxisLocked = 'cancel';
        return;
      }
      if (!dragStartedFromHeader && bodyEl && bodyEl.scrollTop > 0) {
        dragAxisLocked = 'cancel';
        return;
      }
      dragAxisLocked = 'y';
    }

    const now = performance.now();
    const dt = now - lastMoveTime;
    if (dt > 0) {
      recentVelocity = (event.clientY - lastMoveY) / dt;
      lastMoveY = event.clientY;
      lastMoveTime = now;
    }

    if (dy <= 0) {
      dragOffsetY = 0;
      dragging = false;
      return;
    }

    dragging = true;
    entering = false;
    // Rubber-band resist if unsaved input exists so accidental swipes cannot lose data.
    dragOffsetY = hasUnsavedChanges ? Math.min(48, dy * 0.25) : dy;
  }

  function finishDrag(event: PointerEvent): void {
    if (dragPointerId === null || dragPointerId !== event.pointerId) return;
    const staleMs = performance.now() - lastMoveTime;
    const avgVelocity = dragOffsetY / Math.max(1, performance.now() - dragStartTime);
    const velocity = staleMs < 120 ? recentVelocity : avgVelocity;
    const shouldDismiss =
      dragging &&
      !hasUnsavedChanges &&
      (dragOffsetY >= DISMISS_DISTANCE_PX || velocity >= DISMISS_VELOCITY);

    dragPointerId = null;
    dragAxisLocked = 'none';
    recentVelocity = 0;
    dragging = false;
    dragOffsetY = 0;

    if (shouldDismiss) {
      onClose();
    }
  }
</script>

<svelte:window
  onkeydown={handleKeydown}
  onpointermove={handlePointerMove}
  onpointerup={finishDrag}
  onpointercancel={finishDrag}
/>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="modal-backdrop variant-{variant}"
    onclick={handleBackdropClick}
    data-testid={testId ? `${testId}-backdrop` : undefined}
  >
    <div
      bind:this={panelEl}
      class="modal-panel variant-{variant}"
      class:is-entering={entering}
      class:is-dragging={dragging}
      style:max-width={maxWidth}
      style:transform-origin={variant === 'dialog' && dialogOrigin ? dialogOrigin : undefined}
      style:transform={dragOffsetY > 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabindex="-1"
      data-testid={testId}
      onanimationend={(e) => {
        if (e.target === e.currentTarget) {
          entering = false;
        }
      }}
    >
      {#if variant === 'sheet'}
        <div
          class="sheet-grabber-area"
          aria-hidden="true"
          onpointerdown={(e) => handlePointerDown(e, true)}
        >
          <span class="sheet-grabber"></span>
        </div>
      {/if}

      <header
        class="modal-header"
        onpointerdown={(e) => handlePointerDown(e, true)}
      >
        <div class="modal-header-left">
          {#if headerLeft}
            {@render headerLeft()}
          {/if}
          <h2 id={titleId} class="modal-title" class:is-centered={Boolean(headerLeft)}>
            {title}
          </h2>
        </div>

        <div class="modal-header-actions">
          {#if headerExtra}
            {@render headerExtra()}
          {/if}
          {#if showCloseButton}
            <button
              type="button"
              class="icon-close-btn touch-target"
              aria-label={$t('common.close')}
              use:pressable={{ mode: 'button' }}
              onclick={onClose}
              data-testid={testId ? `${testId}-close` : undefined}
            >
              <Icon name="close" size={18} />
            </button>
          {/if}
        </div>
      </header>

      <div
        bind:this={bodyEl}
        class="modal-body"
        onpointerdown={(e) => handlePointerDown(e, false)}
      >
        {@render children()}
      </div>

      {#if footer}
        <footer class="modal-footer">
          {@render footer()}
        </footer>
      {/if}
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background-color: var(--scrim);
    display: flex;
    justify-content: center;
    padding: var(--space-4);
    padding-top: max(var(--space-4), env(safe-area-inset-top, 0px));
    padding-bottom: max(var(--space-4), env(safe-area-inset-bottom, 0px));
    padding-left: max(var(--space-3), env(safe-area-inset-left, 0px));
    padding-right: max(var(--space-3), env(safe-area-inset-right, 0px));
    overflow-y: auto;
    animation: modal-fade-in var(--duration-sheet) var(--ease-out);
  }

  .modal-backdrop.variant-dialog,
  .modal-backdrop.variant-sheet {
    align-items: center;
  }

  .modal-panel {
    width: 100%;
    max-height: calc(100dvh - var(--space-8) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
    background-color: var(--bg-elevated);
    border-radius: var(--radius-md);
    box-shadow: var(--surface-edge), var(--shadow-elevated);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    min-width: 0;
    outline: none;
    transition: transform var(--duration-sheet) var(--ease-out);
  }

  .modal-panel.variant-dialog.is-entering {
    animation: dialog-pop-in 220ms var(--ease-ios);
  }

  .modal-panel.variant-sheet.is-entering {
    animation: sheet-slide-in 260ms var(--ease-ios);
  }

  .modal-panel.is-dragging {
    transition: none;
    animation: none;
  }

  .sheet-grabber-area {
    display: none;
    justify-content: center;
    align-items: center;
    padding: var(--space-2) 0 var(--space-1);
    cursor: grab;
    touch-action: none;
    flex-shrink: 0;
  }

  .sheet-grabber {
    width: 36px;
    height: 4px;
    border-radius: var(--radius-pill);
    background-color: var(--border-strong);
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: 52px;
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-4);
    border-bottom: 1px solid var(--border-hairline);
    background-color: var(--bg-elevated);
    flex-shrink: 0;
  }

  .modal-header-left {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
    flex: 1 1 auto;
  }

  .modal-title {
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
    letter-spacing: -0.01em;
    color: var(--text-primary);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .modal-title.is-centered {
    font-size: var(--text-lg);
  }

  .modal-header-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    flex-shrink: 0;
  }

  .icon-close-btn {
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    border-radius: var(--radius-md);
    color: var(--text-secondary);
    padding: 0;
  }

  .icon-close-btn:active,
  .icon-close-btn:global(.is-pressed) {
    background-color: var(--bg-control);
    color: var(--text-primary);
  }

  @media (hover: hover) and (pointer: fine) {
    .icon-close-btn:hover {
      background-color: var(--bg-control);
      color: var(--text-primary);
    }
  }

  .modal-body {
    flex: 1 1 auto;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--space-4);
    min-width: 0;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
  }

  .modal-footer {
    flex: 0 0 auto;
    padding: var(--space-3) var(--space-4);
    border-top: 1px solid var(--border-hairline);
    background-color: var(--bg-elevated);
  }

  @keyframes modal-fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes dialog-pop-in {
    from {
      opacity: 0;
      transform: scale(0.92);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  @keyframes sheet-slide-in {
    from {
      transform: translate3d(0, 100%, 0);
      opacity: 0.9;
    }
    to {
      transform: translate3d(0, 0, 0);
      opacity: 1;
    }
  }

  @media (max-width: 560px) {
    .modal-backdrop.variant-sheet {
      align-items: flex-end;
      padding: 0;
      padding-top: env(safe-area-inset-top, 0px);
    }

    .modal-panel.variant-sheet {
      max-width: 100% !important;
      max-height: calc(100dvh - var(--space-4) - env(safe-area-inset-top, 0px));
      border-bottom-left-radius: 0;
      border-bottom-right-radius: 0;
      padding-bottom: env(safe-area-inset-bottom, 0px);
    }

    .sheet-grabber-area {
      display: flex;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .modal-backdrop,
    .modal-panel.variant-dialog.is-entering,
    .modal-panel.variant-sheet.is-entering {
      animation: none;
    }
  }
</style>
