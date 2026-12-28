export const TAP_MOVE_THRESHOLD_PX = 8;
export const TAP_SCROLL_THRESHOLD_PX = 6;
export const TRACKPAD_STEP_X_PX = 10;
export const TRACKPAD_STEP_Y_PX = 26;

export type PointerEndResult = 'tap' | 'scroll' | 'consumed';

interface ActivePointerRecord {
  startX: number;
  startY: number;
  startScrollLeft: number;
  moved: boolean;
  consumed: boolean;
}

/**
 * Tracks tap-versus-scroll independently per pointerId so a clean tap
 * immediately after scrolling a horizontal strip is never swallowed by a
 * stale shared drag flag.
 */
export class PointerTapTracker {
  private readonly pointers = new Map<number, ActivePointerRecord>();

  begin(pointerId: number, x: number, y: number, scrollLeft: number): void {
    this.pointers.set(pointerId, {
      startX: x,
      startY: y,
      startScrollLeft: scrollLeft,
      moved: false,
      consumed: false,
    });
  }

  move(pointerId: number, x: number, y: number, scrollLeft: number): boolean {
    const rec = this.pointers.get(pointerId);
    if (!rec) return false;
    if (
      Math.hypot(x - rec.startX, y - rec.startY) > TAP_MOVE_THRESHOLD_PX ||
      Math.abs(scrollLeft - rec.startScrollLeft) > TAP_SCROLL_THRESHOLD_PX
    ) {
      rec.moved = true;
    }
    return rec.moved;
  }

  markScrolled(scrollLeft: number): number[] {
    const cancelledIds: number[] = [];
    for (const [id, rec] of this.pointers.entries()) {
      if (Math.abs(scrollLeft - rec.startScrollLeft) > TAP_SCROLL_THRESHOLD_PX) {
        rec.moved = true;
        cancelledIds.push(id);
      }
    }
    return cancelledIds;
  }

  markConsumed(pointerId: number): void {
    const rec = this.pointers.get(pointerId);
    if (rec) {
      rec.consumed = true;
    }
  }

  isActive(pointerId: number): boolean {
    return this.pointers.has(pointerId);
  }

  isMoved(pointerId: number): boolean {
    return this.pointers.get(pointerId)?.moved ?? true;
  }

  end(pointerId: number, x: number, y: number, scrollLeft: number): PointerEndResult {
    const rec = this.pointers.get(pointerId);
    if (!rec) {
      return 'consumed';
    }
    this.move(pointerId, x, y, scrollLeft);
    this.pointers.delete(pointerId);
    if (rec.consumed) return 'consumed';
    return rec.moved ? 'scroll' : 'tap';
  }

  cancel(pointerId?: number): void {
    if (pointerId === undefined) {
      this.pointers.clear();
    } else {
      this.pointers.delete(pointerId);
    }
  }
}

export interface TrackpadSteps {
  dxSteps: number;
  dySteps: number;
}

/**
 * Converts continuous pointer drags along the cursor trackpad key into
 * discrete caret steps while preserving fractional sub-step remainders.
 */
export class TrackpadDragTracker {
  private pointerId: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private remX = 0;
  private remY = 0;
  private moved = false;

  begin(pointerId: number, x: number, y: number): void {
    this.pointerId = pointerId;
    this.lastX = x;
    this.lastY = y;
    this.remX = 0;
    this.remY = 0;
    this.moved = false;
  }

  move(pointerId: number, x: number, y: number): TrackpadSteps {
    if (this.pointerId !== pointerId) {
      return { dxSteps: 0, dySteps: 0 };
    }
    const dx = x - this.lastX;
    const dy = y - this.lastY;
    this.lastX = x;
    this.lastY = y;

    this.remX += dx;
    this.remY += dy;

    const dxSteps = Math.trunc(this.remX / TRACKPAD_STEP_X_PX);
    const dySteps = Math.trunc(this.remY / TRACKPAD_STEP_Y_PX);

    if (dxSteps !== 0) {
      this.remX -= dxSteps * TRACKPAD_STEP_X_PX;
      this.moved = true;
    }
    if (dySteps !== 0) {
      this.remY -= dySteps * TRACKPAD_STEP_Y_PX;
      this.moved = true;
    }

    return { dxSteps, dySteps };
  }

  end(pointerId: number): boolean {
    if (this.pointerId !== pointerId) return false;
    const didMove = this.moved;
    this.pointerId = null;
    this.remX = 0;
    this.remY = 0;
    this.moved = false;
    return didMove;
  }

  isActive(): boolean {
    return this.pointerId !== null;
  }
}
