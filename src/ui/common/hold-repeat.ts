const REPEAT_INTERVALS_MS = [140, 115, 90, 70, 52, 42] as const;

export function computeRepeatInterval(repeatCount: number): number {
  const safe = Math.max(0, Math.floor(repeatCount));
  const idx = Math.min(safe, REPEAT_INTERVALS_MS.length - 1);
  return REPEAT_INTERVALS_MS[idx]!;
}

export interface HoldRepeaterOptions {
  initialDelayMs?: number;
  fireOnDown?: boolean;
  onFire: (repeatIndex: number) => void;
  intervalForRepeat?: (repeatIndex: number) => number;
}

export interface HoldRepeater {
  start(): void;
  stop(): void;
  isActive(): boolean;
  didRepeat(): boolean;
}

export function createHoldRepeater(options: HoldRepeaterOptions): HoldRepeater {
  const initialDelayMs = options.initialDelayMs ?? 380;
  const fireOnDown = options.fireOnDown ?? false;
  const intervalForRepeat = options.intervalForRepeat ?? computeRepeatInterval;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let active = false;
  let repeated = false;
  let repeatCount = 0;

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleNext(delay: number): void {
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      if (!active) return;
      repeated = true;
      const current = repeatCount++;
      options.onFire(current);
      if (active) {
        scheduleNext(intervalForRepeat(current));
      }
    }, delay);
  }

  return {
    start(): void {
      clearTimer();
      active = true;
      repeated = false;
      repeatCount = 0;
      if (fireOnDown) {
        options.onFire(0);
        repeatCount = 1;
      }
      scheduleNext(initialDelayMs);
    },

    stop(): void {
      active = false;
      clearTimer();
    },

    isActive(): boolean {
      return active;
    },

    didRepeat(): boolean {
      return repeated;
    },
  };
}
