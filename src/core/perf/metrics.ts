export interface TapCounter {
  recordTap: (nowMs?: number) => boolean;
  reset: () => void;
}

export function createTapCounter(
  requiredTaps = 5,
  windowMs = 2500,
): TapCounter {
  let count = 0;
  let lastTapMs = 0;

  return {
    recordTap(nowMs = Date.now()): boolean {
      if (count === 0 || nowMs - lastTapMs > windowMs) {
        count = 1;
      } else {
        count += 1;
      }
      lastTapMs = nowMs;
      if (count >= requiredTaps) {
        count = 0;
        lastTapMs = 0;
        return true;
      }
      return false;
    },
    reset(): void {
      count = 0;
      lastTapMs = 0;
    },
  };
}

export function computeFpsFromFrameDeltas(deltasMs: readonly number[]): number {
  if (deltasMs.length === 0) return 0;
  let sum = 0;
  let valid = 0;
  for (const delta of deltasMs) {
    if (Number.isFinite(delta) && delta > 0) {
      sum += delta;
      valid += 1;
    }
  }
  if (valid === 0 || sum <= 0) return 0;
  return Math.min(120, Math.round((1000 * valid) / sum));
}

export interface PerfSnapshot {
  fps: number;
  longTaskCount: number;
  maxLongTaskMs: number;
  lastInputDelayMs: number;
  maxInputDelayMs: number;
}

export function summarizePerfSnapshot(samples: {
  frameDeltas: readonly number[];
  longTaskDurations: readonly number[];
  inputDelays: readonly number[];
}): PerfSnapshot {
  const fps = computeFpsFromFrameDeltas(samples.frameDeltas);
  let maxLongTaskMs = 0;
  for (const dur of samples.longTaskDurations) {
    if (Number.isFinite(dur) && dur > maxLongTaskMs) {
      maxLongTaskMs = Math.round(dur);
    }
  }

  let maxInputDelayMs = 0;
  let lastInputDelayMs = 0;
  if (samples.inputDelays.length > 0) {
    const tail = samples.inputDelays[samples.inputDelays.length - 1] ?? 0;
    lastInputDelayMs = Number.isFinite(tail) ? Math.max(0, Math.round(tail)) : 0;
    for (const delay of samples.inputDelays) {
      if (Number.isFinite(delay) && delay > maxInputDelayMs) {
        maxInputDelayMs = Math.round(delay);
      }
    }
  }

  return {
    fps,
    longTaskCount: samples.longTaskDurations.length,
    maxLongTaskMs,
    lastInputDelayMs,
    maxInputDelayMs,
  };
}
