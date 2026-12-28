<script lang="ts">
  import { EditorSelection } from '@codemirror/state';
  import type { EditorView } from '@codemirror/view';
  import { onDestroy, onMount } from 'svelte';
  import { t } from '../../core/i18n';
  import { findWordRangeAt } from './mobile-input';

  interface Props {
    active: boolean;
    getView: () => EditorView | null;
    onEditorTap?: () => void;
    onCopy?: () => void | Promise<void>;
    onCut?: () => void | Promise<void>;
    onPaste?: () => void | Promise<void>;
    onSelectAll?: () => void;
  }

  let {
    active,
    getView,
    onEditorTap,
    onCopy,
    onCut,
    onPaste,
    onSelectAll,
  }: Props = $props();

  const LONG_PRESS_MS = 400;
  const MOVE_CANCEL_PX = 10;

  interface RectPos {
    x: number;
    y: number;
  }

  let overlayEl: HTMLDivElement | null = $state(null);
  let menuOpen = $state(false);
  let startHandle = $state<RectPos | null>(null);
  let endHandle = $state<RectPos | null>(null);
  let menuPos = $state<RectPos>({ x: 16, y: 16 });
  let draggingHandle = $state<'start' | 'end' | null>(null);

  let tapTimer: ReturnType<typeof setTimeout> | null = null;
  let tapStartX = 0;
  let tapStartY = 0;
  let tapPointerId: number | null = null;
  let lastTapAt = 0;
  let lastTapPos = -1;
  let rafId = 0;
  let boundScrollDom: HTMLElement | null = null;
  let boundViewDom: HTMLElement | null = null;

  function clearTapTimer(): void {
    if (tapTimer !== null) {
      clearTimeout(tapTimer);
      tapTimer = null;
    }
  }

  function updateHandleGeometry(): void {
    rafId = 0;
    const view = getView();
    if (!active || !view || !overlayEl) {
      startHandle = null;
      endHandle = null;
      return;
    }
    const sel = view.state.selection.main;
    if (sel.empty) {
      startHandle = null;
      endHandle = null;
      return;
    }
    const box = overlayEl.getBoundingClientRect();
    const fromCoords = view.coordsAtPos(sel.from);
    const toCoords = view.coordsAtPos(sel.to);
    if (!fromCoords || !toCoords) {
      startHandle = null;
      endHandle = null;
      return;
    }
    startHandle = {
      x: Math.round(fromCoords.left - box.left),
      y: Math.round(fromCoords.bottom - box.top),
    };
    endHandle = {
      x: Math.round(toCoords.right - box.left),
      y: Math.round(toCoords.bottom - box.top),
    };
    if (menuOpen) {
      const clampedX = Math.max(12, Math.min(startHandle.x, Math.max(12, box.width - 260)));
      const rawY = Math.max(8, fromCoords.top - box.top - 48);
      menuPos = { x: Math.round(clampedX), y: Math.round(rawY) };
    }
  }

  function scheduleGeometry(): void {
    if (rafId) return;
    rafId = window.requestAnimationFrame(updateHandleGeometry);
  }

  function setSelection(anchor: number, head: number): void {
    const view = getView();
    if (!view) return;
    const len = view.state.doc.length;
    const a = Math.max(0, Math.min(anchor, len));
    const h = Math.max(0, Math.min(head, len));
    view.dispatch({
      selection: EditorSelection.range(a, h),
      scrollIntoView: false,
    });
    scheduleGeometry();
  }

  function posAtClient(clientX: number, clientY: number): number | null {
    const view = getView();
    if (!view) return null;
    return view.posAtCoords({ x: clientX, y: clientY }, false);
  }

  function handleViewPointerDown(event: PointerEvent): void {
    if (!active) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.compat-handle, .compat-menu')) return;

    tapPointerId = event.pointerId;
    tapStartX = event.clientX;
    tapStartY = event.clientY;
    clearTapTimer();

    const pos = posAtClient(event.clientX, event.clientY);
    tapTimer = setTimeout(() => {
      tapTimer = null;
      const view = getView();
      if (!view || pos === null) return;
      const range = findWordRangeAt(view.state.doc.toString(), pos);
      if (range.to > range.from) {
        setSelection(range.from, range.to);
      } else {
        setSelection(pos, pos);
      }
      menuOpen = true;
      scheduleGeometry();
      onEditorTap?.();
    }, LONG_PRESS_MS);
  }

  function handleViewPointerMove(event: PointerEvent): void {
    if (tapPointerId !== event.pointerId || tapTimer === null) return;
    if (Math.hypot(event.clientX - tapStartX, event.clientY - tapStartY) > MOVE_CANCEL_PX) {
      clearTapTimer();
    }
  }

  function handleViewPointerUp(event: PointerEvent): void {
    if (tapPointerId !== event.pointerId) return;
    const hadTimer = tapTimer !== null;
    clearTapTimer();
    tapPointerId = null;

    const view = getView();
    if (!view || !hadTimer) return;
    if (Math.hypot(event.clientX - tapStartX, event.clientY - tapStartY) > MOVE_CANCEL_PX) {
      return;
    }
    const pos = posAtClient(event.clientX, event.clientY);
    if (pos === null) return;

    const now = Date.now();
    if (now - lastTapAt < 350 && Math.abs(pos - lastTapPos) <= 2) {
      const range = findWordRangeAt(view.state.doc.toString(), pos);
      setSelection(range.from, range.to);
      menuOpen = true;
      lastTapAt = 0;
    } else {
      setSelection(pos, pos);
      menuOpen = false;
      lastTapAt = now;
      lastTapPos = pos;
    }
    view.focus();
    onEditorTap?.();
    scheduleGeometry();
  }

  function handleHandleDown(event: PointerEvent, kind: 'start' | 'end'): void {
    event.preventDefault();
    event.stopPropagation();
    draggingHandle = kind;
    const el = event.currentTarget as HTMLElement;
    try {
      el.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic events.
    }
  }

  function handleHandleMove(event: PointerEvent): void {
    if (!draggingHandle) return;
    event.preventDefault();
    const view = getView();
    if (!view) return;
    const pos = posAtClient(event.clientX, event.clientY);
    if (pos === null) return;
    const sel = view.state.selection.main;
    if (draggingHandle === 'start') {
      const nextFrom = Math.min(pos, sel.to);
      setSelection(nextFrom, sel.to);
    } else {
      const nextTo = Math.max(pos, sel.from);
      setSelection(sel.from, nextTo);
    }
  }

  function handleHandleUp(event: PointerEvent): void {
    if (!draggingHandle) return;
    const el = event.currentTarget as HTMLElement;
    try {
      el.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore.
    }
    draggingHandle = null;
    scheduleGeometry();
  }

  function bindViewListeners(): void {
    const view = getView();
    const nextDom = view?.contentDOM ?? null;
    const nextScroll = view?.scrollDOM ?? null;

    if (boundViewDom && boundViewDom !== nextDom) {
      boundViewDom.removeEventListener('pointerdown', handleViewPointerDown);
      boundViewDom.removeEventListener('pointermove', handleViewPointerMove);
      boundViewDom.removeEventListener('pointerup', handleViewPointerUp);
      boundViewDom.removeEventListener('pointercancel', clearTapTimer);
    }
    if (boundScrollDom && boundScrollDom !== nextScroll) {
      boundScrollDom.removeEventListener('scroll', scheduleGeometry);
    }

    boundViewDom = nextDom;
    boundScrollDom = nextScroll;
    if (boundViewDom) {
      boundViewDom.addEventListener('pointerdown', handleViewPointerDown, { passive: true });
      boundViewDom.addEventListener('pointermove', handleViewPointerMove, { passive: true });
      boundViewDom.addEventListener('pointerup', handleViewPointerUp, { passive: true });
      boundViewDom.addEventListener('pointercancel', clearTapTimer, { passive: true });
    }
    if (boundScrollDom) {
      boundScrollDom.addEventListener('scroll', scheduleGeometry, { passive: true });
    }
  }

  $effect(() => {
    void active;
    if (!active) {
      menuOpen = false;
      startHandle = null;
      endHandle = null;
      return;
    }
    bindViewListeners();
    scheduleGeometry();
  });

  onMount(() => {
    bindViewListeners();
    const interval = window.setInterval(() => {
      if (!active) return;
      if (!boundViewDom && getView()) {
        bindViewListeners();
      }
      scheduleGeometry();
    }, 180);

    return () => {
      window.clearInterval(interval);
    };
  });

  onDestroy(() => {
    clearTapTimer();
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (boundViewDom) {
      boundViewDom.removeEventListener('pointerdown', handleViewPointerDown);
      boundViewDom.removeEventListener('pointermove', handleViewPointerMove);
      boundViewDom.removeEventListener('pointerup', handleViewPointerUp);
      boundViewDom.removeEventListener('pointercancel', clearTapTimer);
    }
    if (boundScrollDom) {
      boundScrollDom.removeEventListener('scroll', scheduleGeometry);
    }
  });
</script>

{#if active}
  <div
    class="compat-overlay"
    bind:this={overlayEl}
    data-testid="compat-selection-overlay"
  >
    {#if startHandle}
      <button
        type="button"
        class="compat-handle is-start"
        tabindex="-1"
        aria-label="Selection start"
        data-testid="compat-handle-start"
        style:transform={`translate3d(${startHandle.x}px, ${startHandle.y}px, 0)`}
        onpointerdown={(e) => handleHandleDown(e, 'start')}
        onpointermove={handleHandleMove}
        onpointerup={handleHandleUp}
        onpointercancel={handleHandleUp}
      ></button>
    {/if}

    {#if endHandle}
      <button
        type="button"
        class="compat-handle is-end"
        tabindex="-1"
        aria-label="Selection end"
        data-testid="compat-handle-end"
        style:transform={`translate3d(${endHandle.x}px, ${endHandle.y}px, 0)`}
        onpointerdown={(e) => handleHandleDown(e, 'end')}
        onpointermove={handleHandleMove}
        onpointerup={handleHandleUp}
        onpointercancel={handleHandleUp}
      ></button>
    {/if}

    {#if menuOpen}
      <div
        class="compat-menu"
        role="menu"
        data-testid="compat-edit-menu"
        style:transform={`translate3d(${menuPos.x}px, ${menuPos.y}px, 0)`}
      >
        <button
          type="button"
          class="compat-menu-btn"
          role="menuitem"
          tabindex="-1"
          data-testid="compat-copy"
          onpointerdown={(e) => {
            e.preventDefault();
            menuOpen = false;
            void onCopy?.();
          }}
        >
          {$t('keyboard.copy')}
        </button>
        <button
          type="button"
          class="compat-menu-btn"
          role="menuitem"
          tabindex="-1"
          data-testid="compat-cut"
          onpointerdown={(e) => {
            e.preventDefault();
            menuOpen = false;
            void onCut?.();
          }}
        >
          {$t('keyboard.cut')}
        </button>
        <button
          type="button"
          class="compat-menu-btn"
          role="menuitem"
          tabindex="-1"
          data-testid="compat-paste"
          onpointerdown={(e) => {
            e.preventDefault();
            menuOpen = false;
            void onPaste?.();
          }}
        >
          {$t('keyboard.paste')}
        </button>
        <button
          type="button"
          class="compat-menu-btn"
          role="menuitem"
          tabindex="-1"
          data-testid="compat-select-all"
          onpointerdown={(e) => {
            e.preventDefault();
            onSelectAll?.();
            scheduleGeometry();
          }}
        >
          {$t('keyboard.selectAll')}
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .compat-overlay {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 15;
    overflow: hidden;
  }

  .compat-handle {
    position: absolute;
    left: 0;
    top: 0;
    width: 28px;
    height: 28px;
    margin-left: -14px;
    margin-top: -2px;
    padding: 0;
    border: 0;
    background: transparent;
    pointer-events: auto;
    touch-action: none;
    display: flex;
    align-items: flex-start;
    justify-content: center;
  }

  .compat-handle::before {
    content: '';
    width: 14px;
    height: 14px;
    border-radius: var(--radius-pill);
    background-color: var(--accent);
    box-shadow: var(--shadow-card);
  }

  .compat-menu {
    position: absolute;
    left: 0;
    top: 0;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-elevated);
    pointer-events: auto;
    max-width: calc(100% - var(--space-4));
    overflow-x: auto;
  }

  .compat-menu-btn {
    min-height: 36px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }

  .compat-menu-btn:active {
    background-color: var(--bg-control-hover);
  }
</style>
