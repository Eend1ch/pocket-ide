import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeRepeatInterval, createHoldRepeater } from './hold-repeat';

describe('hold-repeat helper', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('accelerates repeat interval down to the floor', () => {
    const intervals = [0, 1, 2, 3, 4, 5, 10].map(computeRepeatInterval);
    expect(intervals[0]).toBeGreaterThan(intervals[2]!);
    expect(intervals[2]).toBeGreaterThan(intervals[5]!);
    expect(intervals[6]).toBe(intervals[5]);
  });

  it('waits initial delay, repeats with acceleration, and stops cleanly', () => {
    const fired: number[] = [];
    const repeater = createHoldRepeater({
      initialDelayMs: 380,
      onFire: (idx) => fired.push(idx),
    });

    repeater.start();
    vi.advanceTimersByTime(379);
    expect(fired).toEqual([]);
    expect(repeater.didRepeat()).toBe(false);

    vi.advanceTimersByTime(1);
    expect(fired).toEqual([0]);
    expect(repeater.didRepeat()).toBe(true);

    vi.advanceTimersByTime(140);
    expect(fired).toEqual([0, 1]);

    vi.advanceTimersByTime(115);
    expect(fired).toEqual([0, 1, 2]);

    repeater.stop();
    vi.advanceTimersByTime(500);
    expect(fired).toEqual([0, 1, 2]);
  });
});
