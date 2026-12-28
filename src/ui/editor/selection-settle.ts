export interface TouchSelectionGateCallbacks {
  onPauseDecorations: () => void;
  onResumeDecorations: () => void;
  onFingerDownChange: (down: boolean) => void;
  onSettledSelectionChange: (hasSelection: boolean) => void;
}

export interface TouchSelectionGateOptions {
  /** Treat rapid selection bursts on touch devices as active native handle drags. */
  isTouchDevice?: boolean;
  /** Window within which repeated selection updates indicate a native handle drag. */
  dragBurstWindowMs?: number;
  /** Delay after drag/touch settles before re-enabling decorations. */
  resumeDelayMs?: number;
  /** Clock override for deterministic tests. */
  now?: () => number;
}

export interface TouchSelectionGate {
  notifyTouchStart(touchCount: number, hasSelection: boolean): void;
  notifyTouchEnd(remainingTouchCount: number): void;
  notifyMouseDown(hasSelection: boolean): void;
  notifyMouseUp(): void;
  notifySelectionUpdate(hasSelection: boolean): void;
  isFingerDown(): boolean;
  areDecorationsPaused(): boolean;
  destroy(): void;
}

export function createTouchSelectionGate(
  callbacks: TouchSelectionGateCallbacks,
  options: TouchSelectionGateOptions = {},
): TouchSelectionGate {
  const isTouchDevice = options.isTouchDevice ?? false;
  const dragBurstWindowMs = options.dragBurstWindowMs ?? 220;
  const resumeDelayMs = options.resumeDelayMs ?? 180;
  const now = options.now ?? (() => Date.now());

  let fingerDown = false;
  let mouseDown = false;
  let rawHasSelection = false;
  let settledHasSelection = false;
  let decorationsPaused = false;
  let nativeHandleDragging = false;
  let lastSelectionUpdateMs = -Infinity;

  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  function clearResumeTimer(): void {
    if (resumeTimer !== null) {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  }

  function clearSettleTimer(): void {
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
  }

  function pauseDecorations(): void {
    clearResumeTimer();
    if (!decorationsPaused) {
      decorationsPaused = true;
      callbacks.onPauseDecorations();
    }
  }

  function scheduleResumeDecorations(): void {
    clearResumeTimer();
    if (!decorationsPaused) return;
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      if (fingerDown || mouseDown || nativeHandleDragging) return;
      if (decorationsPaused) {
        decorationsPaused = false;
        callbacks.onResumeDecorations();
      }
    }, resumeDelayMs);
  }

  function emitSettledSelection(next: boolean): void {
    if (settledHasSelection === next) return;
    settledHasSelection = next;
    callbacks.onSettledSelectionChange(next);
  }

  function setFingerDown(next: boolean): void {
    if (fingerDown === next) return;
    fingerDown = next;
    callbacks.onFingerDownChange(next);
  }

  return {
    notifyTouchStart(touchCount: number, hasSelection: boolean): void {
      rawHasSelection = hasSelection;
      if (touchCount > 0) {
        clearSettleTimer();
        setFingerDown(true);
        if (hasSelection) {
          pauseDecorations();
        }
      }
    },

    notifyTouchEnd(remainingTouchCount: number): void {
      if (remainingTouchCount > 0) return;
      nativeHandleDragging = false;
      clearSettleTimer();
      setFingerDown(false);
      emitSettledSelection(rawHasSelection);
      scheduleResumeDecorations();
    },

    notifyMouseDown(hasSelection: boolean): void {
      rawHasSelection = hasSelection;
      mouseDown = true;
      clearSettleTimer();
      if (hasSelection) {
        pauseDecorations();
      }
    },

    notifyMouseUp(): void {
      if (!mouseDown) return;
      mouseDown = false;
      emitSettledSelection(rawHasSelection);
      scheduleResumeDecorations();
    },

    notifySelectionUpdate(hasSelection: boolean): void {
      const ts = now();
      const prevTs = lastSelectionUpdateMs;
      lastSelectionUpdateMs = ts;
      rawHasSelection = hasSelection;

      if (fingerDown || mouseDown) {
        pauseDecorations();
        return;
      }

      // iOS native selection handle drags can fire selectionchange bursts
      // without delivering touchstart to .cm-content.
      if (isTouchDevice && hasSelection && ts - prevTs <= dragBurstWindowMs) {
        nativeHandleDragging = true;
        pauseDecorations();
        clearSettleTimer();
        settleTimer = setTimeout(() => {
          settleTimer = null;
          nativeHandleDragging = false;
          emitSettledSelection(rawHasSelection);
          scheduleResumeDecorations();
        }, dragBurstWindowMs);
        return;
      }

      if (nativeHandleDragging) {
        clearSettleTimer();
        settleTimer = setTimeout(() => {
          settleTimer = null;
          nativeHandleDragging = false;
          emitSettledSelection(rawHasSelection);
          scheduleResumeDecorations();
        }, dragBurstWindowMs);
        return;
      }

      emitSettledSelection(hasSelection);
      scheduleResumeDecorations();
    },

    isFingerDown(): boolean {
      return fingerDown || mouseDown || nativeHandleDragging;
    },

    areDecorationsPaused(): boolean {
      return decorationsPaused;
    },

    destroy(): void {
      clearResumeTimer();
      clearSettleTimer();
    },
  };
}
