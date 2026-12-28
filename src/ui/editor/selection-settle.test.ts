import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTouchSelectionGate } from './selection-settle';

describe('createTouchSelectionGate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('freezes settled selection and pauses decorations while finger is down, then settles on touchend', () => {
    const onPauseDecorations = vi.fn();
    const onResumeDecorations = vi.fn();
    const onFingerDownChange = vi.fn();
    const onSettledSelectionChange = vi.fn();

    const gate = createTouchSelectionGate({
      onPauseDecorations,
      onResumeDecorations,
      onFingerDownChange,
      onSettledSelectionChange,
    });

    gate.notifyTouchStart(1, false);
    expect(onFingerDownChange).toHaveBeenLastCalledWith(true);

    gate.notifySelectionUpdate(true);
    expect(onPauseDecorations).toHaveBeenCalledTimes(1);
    expect(onSettledSelectionChange).not.toHaveBeenCalled();

    gate.notifySelectionUpdate(true);
    expect(onPauseDecorations).toHaveBeenCalledTimes(1);

    gate.notifyTouchEnd(0);
    expect(onFingerDownChange).toHaveBeenLastCalledWith(false);
    expect(onSettledSelectionChange).toHaveBeenCalledWith(true);
    expect(onResumeDecorations).not.toHaveBeenCalled();

    vi.advanceTimersByTime(180);
    expect(onResumeDecorations).toHaveBeenCalledTimes(1);
    gate.destroy();
  });

  it('treats rapid selection bursts on touch devices as handle drags even without touchstart', () => {
    let nowMs = 1000;
    const onPauseDecorations = vi.fn();
    const onResumeDecorations = vi.fn();
    const onSettledSelectionChange = vi.fn();

    const gate = createTouchSelectionGate(
      {
        onPauseDecorations,
        onResumeDecorations,
        onFingerDownChange: vi.fn(),
        onSettledSelectionChange,
      },
      { isTouchDevice: true, dragBurstWindowMs: 220, resumeDelayMs: 180, now: () => nowMs },
    );

    gate.notifySelectionUpdate(true);
    expect(onSettledSelectionChange).toHaveBeenLastCalledWith(true);

    nowMs = 1100;
    gate.notifySelectionUpdate(true);
    expect(onPauseDecorations).toHaveBeenCalledTimes(1);
    expect(gate.isFingerDown()).toBe(true);

    vi.advanceTimersByTime(220);
    expect(gate.isFingerDown()).toBe(false);
    vi.advanceTimersByTime(180);
    expect(onResumeDecorations).toHaveBeenCalledTimes(1);
    gate.destroy();
  });
});
