export type PressableMode = 'button' | 'row';

export interface PressableOptions {
  mode?: PressableMode;
  disabled?: boolean;
}

export interface PointerOrigin {
  x: number;
  y: number;
  ts: number;
}

const MOVE_CANCEL_PX = 6;
const ROW_DELAY_MS = 65;

let lastPointerOrigin: PointerOrigin | null = null;
let originListenerBound = false;

function ensureOriginListener(): void {
  if (originListenerBound || typeof document === 'undefined') return;
  originListenerBound = true;
  document.addEventListener(
    'pointerdown',
    (event: PointerEvent) => {
      if (event.clientX === 0 && event.clientY === 0) return;
      lastPointerOrigin = {
        x: event.clientX,
        y: event.clientY,
        ts: Date.now(),
      };
    },
    { capture: true, passive: true },
  );
}

ensureOriginListener();

export function getLastPointerOrigin(maxAgeMs = 800): PointerOrigin | null {
  if (!lastPointerOrigin) return null;
  if (Date.now() - lastPointerOrigin.ts > maxAgeMs) return null;
  return lastPointerOrigin;
}

/**
 * Provides immediate touch press feedback on buttons and scroll-safe
 * background tinting on list rows without triggering during scrolling.
 */
export function pressable(node: HTMLElement, options: PressableOptions = {}) {
  ensureOriginListener();
  let mode: PressableMode = options.mode ?? 'button';
  let disabled = Boolean(options.disabled);
  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let delayTimer: ReturnType<typeof setTimeout> | null = null;

  function clearDelay(): void {
    if (delayTimer !== null) {
      clearTimeout(delayTimer);
      delayTimer = null;
    }
  }

  function release(): void {
    clearDelay();
    activePointerId = null;
    node.classList.remove('is-pressed');
  }

  function isNodeDisabled(): boolean {
    return (
      disabled ||
      (node instanceof HTMLButtonElement && node.disabled) ||
      node.getAttribute('aria-disabled') === 'true'
    );
  }

  function handlePointerDown(event: PointerEvent): void {
    if (isNodeDisabled()) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;

    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;

    if (mode === 'button') {
      node.classList.add('is-pressed');
    } else {
      clearDelay();
      delayTimer = setTimeout(() => {
        delayTimer = null;
        if (activePointerId !== null && !isNodeDisabled()) {
          node.classList.add('is-pressed');
        }
      }, ROW_DELAY_MS);
    }
  }

  function handlePointerMove(event: PointerEvent): void {
    if (activePointerId !== event.pointerId) return;
    const dx = Math.abs(event.clientX - startX);
    const dy = Math.abs(event.clientY - startY);
    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
      release();
    }
  }

  function handlePointerEnd(event: PointerEvent): void {
    if (activePointerId === event.pointerId) {
      release();
    }
  }

  function handleScroll(): void {
    if (activePointerId !== null || node.classList.contains('is-pressed')) {
      release();
    }
  }

  function syncModeAttr(): void {
    if (mode === 'row') {
      node.setAttribute('data-press-row', '');
    } else {
      node.removeAttribute('data-press-row');
    }
  }

  syncModeAttr();
  node.addEventListener('pointerdown', handlePointerDown);
  node.addEventListener('pointermove', handlePointerMove, { passive: true });
  node.addEventListener('pointerup', handlePointerEnd);
  node.addEventListener('pointercancel', handlePointerEnd);
  node.addEventListener('pointerleave', handlePointerEnd);
  window.addEventListener('scroll', handleScroll, { capture: true, passive: true });

  return {
    update(next: PressableOptions = {}) {
      mode = next.mode ?? 'button';
      disabled = Boolean(next.disabled);
      syncModeAttr();
      if (disabled) release();
    },
    destroy() {
      release();
      node.removeAttribute('data-press-row');
      node.removeEventListener('pointerdown', handlePointerDown);
      node.removeEventListener('pointermove', handlePointerMove);
      node.removeEventListener('pointerup', handlePointerEnd);
      node.removeEventListener('pointercancel', handlePointerEnd);
      node.removeEventListener('pointerleave', handlePointerEnd);
      window.removeEventListener('scroll', handleScroll, { capture: true });
    },
  };
}
