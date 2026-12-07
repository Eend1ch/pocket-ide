import { describe, expect, it } from 'vitest';
import {
  computeFpsFromFrameDeltas,
  createTapCounter,
  summarizePerfSnapshot,
} from './metrics';

describe('performance metrics & debug tap counter', () => {
  it('triggers only after required rapid taps and resets cleanly', () => {
    const counter = createTapCounter(5, 2000);
    expect(counter.recordTap(1000)).toBe(false);
    expect(counter.recordTap(1200)).toBe(false);
    expect(counter.recordTap(1400)).toBe(false);
    expect(counter.recordTap(1600)).toBe(false);
    expect(counter.recordTap(1800)).toBe(true);

    // Next sequence requires full 5 taps again
    expect(counter.recordTap(2000)).toBe(false);
    expect(counter.recordTap(5000)).toBe(false); // Window expired -> reset to 1
  });

  it('computes FPS and summarizes long tasks & input delays accurately', () => {
    expect(computeFpsFromFrameDeltas([])).toBe(0);
    expect(computeFpsFromFrameDeltas([16.67, 16.67, 16.66])).toBe(60);

    const summary = summarizePerfSnapshot({
      frameDeltas: [16.6, 16.7, 33.3],
      longTaskDurations: [54.2, 81.9],
      inputDelays: [4.1, 18.6, 7.2],
    });
    expect(summary).toEqual({
      fps: 45,
      longTaskCount: 2,
      maxLongTaskMs: 82,
      lastInputDelayMs: 7,
      maxInputDelayMs: 19,
    });
  });
});
