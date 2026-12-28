import { describe, expect, it } from 'vitest';
import {
  PointerTapTracker,
  TRACKPAD_STEP_X_PX,
  TRACKPAD_STEP_Y_PX,
  TrackpadDragTracker,
} from './gestures';

describe('PointerTapTracker', () => {
  it('treats a clean tap right after scrolling as tap instead of swallowing it', () => {
    const tracker = new PointerTapTracker();

    // Pointer 1 scrolls the strip from 0 -> 140
    tracker.begin(1, 200, 10, 0);
    expect(tracker.markScrolled(140)).toEqual([1]);
    expect(tracker.end(1, 60, 10, 140)).toBe('scroll');

    // Pointer 2 taps immediately at new scrollLeft=140
    tracker.begin(2, 120, 10, 140);
    expect(tracker.end(2, 122, 11, 140)).toBe('tap');
  });

  it('tracks independent pointers and consumed long-presses cleanly', () => {
    const tracker = new PointerTapTracker();
    tracker.begin(10, 50, 10, 0);
    tracker.begin(11, 150, 10, 0);

    tracker.markConsumed(10);
    expect(tracker.end(10, 50, 10, 0)).toBe('consumed');
    expect(tracker.end(11, 151, 10, 0)).toBe('tap');
  });
});

describe('TrackpadDragTracker', () => {
  it('accumulates sub-step deltas and emits exact horizontal and vertical caret steps', () => {
    const tp = new TrackpadDragTracker();
    tp.begin(7, 100, 50);

    expect(tp.move(7, 100 + TRACKPAD_STEP_X_PX - 4, 50)).toEqual({
      dxSteps: 0,
      dySteps: 0,
    });
    expect(tp.move(7, 100 + TRACKPAD_STEP_X_PX + 2, 50 - TRACKPAD_STEP_Y_PX)).toEqual({
      dxSteps: 1,
      dySteps: -1,
    });
    expect(tp.end(7)).toBe(true);
    expect(tp.isActive()).toBe(false);
  });
});
