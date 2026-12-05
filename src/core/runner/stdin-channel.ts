export const STDIN_STATE = {
  IDLE: 0,
  WAITING_FOR_INPUT: 1,
  DATA_READY: 2,
  EOF: 3,
  ABORTED: 4,
  LOCKED: 5,
} as const;

export type StdinStateCode = (typeof STDIN_STATE)[keyof typeof STDIN_STATE];

export const DEFAULT_STDIN_BUFFER_BYTES = 64 * 1024;
export const STDIN_CONTROL_SLOTS = 4;
export const STDIN_DATA_OFFSET = STDIN_CONTROL_SLOTS * Int32Array.BYTES_PER_ELEMENT;

export function isSharedArrayBufferAvailable(): boolean {
  return typeof SharedArrayBuffer !== 'undefined';
}

interface WaitAsyncResult {
  async: boolean;
  value: Promise<'ok' | 'not-equal' | 'timed-out'> | 'not-equal' | 'timed-out';
}

type AtomicsWithWaitAsync = typeof Atomics & {
  waitAsync?: (
    typedArray: Int32Array,
    index: number,
    value: number,
    timeout?: number,
  ) => WaitAsyncResult;
};

/**
 * Main-thread host for SharedArrayBuffer + Atomics synchronous stdin and abort signaling.
 * Layout:
 * - Int32Array slots [0..3]: [state, byteLength, eofAfterData, reserved]
 * - Uint8Array [16..]: UTF-8 encoded line buffer (default 64 KB)
 */
export class StdinHost {
  readonly buffer: SharedArrayBuffer;
  readonly byteCapacity: number;

  private readonly ctrl: Int32Array;
  private readonly data: Uint8Array;
  private readonly encoder = new TextEncoder();
  private readonly overflowQueue: Uint8Array[] = [];
  private eofQueued = false;
  private aborted = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private waitAsyncPending = false;
  private pushedBytesCount = 0;

  constructor(byteCapacity: number = DEFAULT_STDIN_BUFFER_BYTES) {
    if (!isSharedArrayBufferAvailable()) {
      throw new Error(
        'SharedArrayBuffer is unavailable. Cross-origin isolation (COOP/COEP) is required for synchronous stdin.',
      );
    }
    if (!Number.isInteger(byteCapacity) || byteCapacity <= 0) {
      throw new RangeError('StdinHost byteCapacity must be a positive integer.');
    }

    this.byteCapacity = byteCapacity;
    this.buffer = new SharedArrayBuffer(STDIN_DATA_OFFSET + byteCapacity);
    this.ctrl = new Int32Array(this.buffer, 0, STDIN_CONTROL_SLOTS);
    this.data = new Uint8Array(this.buffer, STDIN_DATA_OFFSET);
  }

  get bytesPushed(): number {
    return this.pushedBytesCount;
  }

  pushLine(line: string): void {
    if (this.aborted || this.eofQueued) {
      return;
    }

    const normalized = line.endsWith('\r\n')
      ? line.slice(0, -2)
      : line.endsWith('\n')
        ? line.slice(0, -1)
        : line;

    const encoded = this.encoder.encode(`${normalized}\n`);
    this.pushedBytesCount += encoded.byteLength;
    this.overflowQueue.push(encoded);
    this.flush();
  }

  pushText(text: string): void {
    if (this.aborted || this.eofQueued || text.length === 0) {
      return;
    }
    const normalized = text.replace(/\r\n/g, '\n');
    const payload = normalized.endsWith('\n') ? normalized : `${normalized}\n`;
    const encoded = this.encoder.encode(payload);
    this.pushedBytesCount += encoded.byteLength;
    this.overflowQueue.push(encoded);
    this.flush();
  }

  sendEof(): void {
    if (this.aborted || this.eofQueued) {
      return;
    }
    this.eofQueued = true;
    this.flush();
  }

  abort(): void {
    this.aborted = true;
    this.overflowQueue.length = 0;
    this.clearFlushTimer();
    Atomics.store(this.ctrl, 2, 0);
    Atomics.store(this.ctrl, 0, STDIN_STATE.ABORTED);
    Atomics.notify(this.ctrl, 0);
  }

  isWaiting(): boolean {
    return Atomics.load(this.ctrl, 0) === STDIN_STATE.WAITING_FOR_INPUT;
  }

  isAborted(): boolean {
    return this.aborted || Atomics.load(this.ctrl, 0) === STDIN_STATE.ABORTED;
  }

  private clearFlushTimer(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private drainQueueIntoData(startOffset: number): number {
    let offset = startOffset;
    while (this.overflowQueue.length > 0 && offset < this.byteCapacity) {
      const head = this.overflowQueue[0];
      if (!head || head.byteLength === 0) {
        this.overflowQueue.shift();
        continue;
      }

      const available = this.byteCapacity - offset;
      if (head.byteLength <= available) {
        this.data.set(head, offset);
        offset += head.byteLength;
        this.overflowQueue.shift();
      } else {
        this.data.set(head.subarray(0, available), offset);
        offset += available;
        this.overflowQueue[0] = head.subarray(available);
      }
    }
    return offset;
  }

  private flush(): void {
    if (this.aborted) {
      return;
    }

    const state = Atomics.load(this.ctrl, 0);
    if (state === STDIN_STATE.ABORTED || state === STDIN_STATE.EOF) {
      this.overflowQueue.length = 0;
      this.clearFlushTimer();
      return;
    }

    if (state === STDIN_STATE.LOCKED) {
      this.scheduleFlush();
      return;
    }

    if (state === STDIN_STATE.IDLE || state === STDIN_STATE.WAITING_FOR_INPUT) {
      if (this.overflowQueue.length === 0) {
        if (this.eofQueued) {
          if (Atomics.compareExchange(this.ctrl, 0, state, STDIN_STATE.LOCKED) !== state) {
            this.scheduleFlush();
            return;
          }
          Atomics.store(this.ctrl, 2, 1);
          Atomics.store(this.ctrl, 0, STDIN_STATE.EOF);
          Atomics.notify(this.ctrl, 0);
          this.clearFlushTimer();
        }
        return;
      }

      if (Atomics.compareExchange(this.ctrl, 0, state, STDIN_STATE.LOCKED) !== state) {
        this.scheduleFlush();
        return;
      }

      const written = this.drainQueueIntoData(0);
      const eofNow = this.overflowQueue.length === 0 && this.eofQueued ? 1 : 0;
      Atomics.store(this.ctrl, 1, written);
      Atomics.store(this.ctrl, 2, eofNow);
      Atomics.store(this.ctrl, 0, STDIN_STATE.DATA_READY);
      Atomics.notify(this.ctrl, 0);

      if (this.overflowQueue.length > 0 || (this.eofQueued && eofNow === 0)) {
        this.scheduleFlush();
      } else {
        this.clearFlushTimer();
      }
      return;
    }

    if (state === STDIN_STATE.DATA_READY) {
      if (this.overflowQueue.length === 0 && !this.eofQueued) {
        return;
      }

      if (
        Atomics.compareExchange(
          this.ctrl,
          0,
          STDIN_STATE.DATA_READY,
          STDIN_STATE.LOCKED,
        ) !== STDIN_STATE.DATA_READY
      ) {
        this.scheduleFlush();
        return;
      }

      const existingLen = Atomics.load(this.ctrl, 1);
      const nextLen = this.drainQueueIntoData(existingLen);
      const eofNow = this.overflowQueue.length === 0 && this.eofQueued ? 1 : 0;
      Atomics.store(this.ctrl, 1, nextLen);
      Atomics.store(this.ctrl, 2, eofNow);
      Atomics.store(this.ctrl, 0, STDIN_STATE.DATA_READY);
      Atomics.notify(this.ctrl, 0);

      if (this.overflowQueue.length > 0 || (this.eofQueued && eofNow === 0)) {
        this.scheduleFlush();
      } else {
        this.clearFlushTimer();
      }
    }
  }

  private scheduleFlush(): void {
    if (this.aborted) {
      return;
    }

    const waitAsyncFn = (Atomics as AtomicsWithWaitAsync).waitAsync;
    if (typeof waitAsyncFn === 'function' && !this.waitAsyncPending) {
      const currentState = Atomics.load(this.ctrl, 0);
      if (
        currentState === STDIN_STATE.DATA_READY ||
        currentState === STDIN_STATE.LOCKED
      ) {
        this.waitAsyncPending = true;
        const result = waitAsyncFn(this.ctrl, 0, currentState);
        if (result.async && result.value instanceof Promise) {
          void result.value.then(() => {
            this.waitAsyncPending = false;
            this.flush();
          });
          return;
        }
        this.waitAsyncPending = false;
      }
    }

    if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flush();
      }, 4);
    }
  }
}

export interface StdinWorkerClientOptions {
  onWaitingChange?: (waiting: boolean) => void;
}

/**
 * Worker-thread client for SharedArrayBuffer + Atomics synchronous line reading.
 */
export class StdinWorkerClient {
  private readonly ctrl: Int32Array;
  private readonly data: Uint8Array;
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });
  private readonly queuedLines: string[] = [];
  private readonly onWaitingChange?: (waiting: boolean) => void;
  private partialLine = '';
  private eofReached = false;
  private aborted = false;

  constructor(buffer: SharedArrayBuffer, options?: StdinWorkerClientOptions) {
    this.ctrl = new Int32Array(buffer, 0, STDIN_CONTROL_SLOTS);
    this.data = new Uint8Array(buffer, STDIN_DATA_OFFSET);
    this.onWaitingChange = options?.onWaitingChange;
  }

  readLineSync(): string | null {
    if (this.aborted || Atomics.load(this.ctrl, 0) === STDIN_STATE.ABORTED) {
      this.aborted = true;
      this.queuedLines.length = 0;
      this.partialLine = '';
      return null;
    }

    if (this.queuedLines.length > 0) {
      return this.queuedLines.shift() ?? null;
    }

    if (this.eofReached) {
      if (this.partialLine.length > 0) {
        const rem = this.partialLine;
        this.partialLine = '';
        return rem;
      }
      return null;
    }

    while (true) {
      const state = Atomics.load(this.ctrl, 0);

      if (state === STDIN_STATE.ABORTED) {
        this.aborted = true;
        this.queuedLines.length = 0;
        this.partialLine = '';
        return null;
      }

      if (state === STDIN_STATE.EOF) {
        this.eofReached = true;
        const flushed = this.decoder.decode(new Uint8Array(0), { stream: false });
        if (flushed) {
          this.partialLine += flushed;
        }
        if (this.partialLine.length > 0) {
          const rem = this.partialLine.endsWith('\r')
            ? this.partialLine.slice(0, -1)
            : this.partialLine;
          this.partialLine = '';
          return rem;
        }
        return null;
      }

      if (state === STDIN_STATE.DATA_READY) {
        if (
          Atomics.compareExchange(
            this.ctrl,
            0,
            STDIN_STATE.DATA_READY,
            STDIN_STATE.LOCKED,
          ) !== STDIN_STATE.DATA_READY
        ) {
          continue;
        }

        const len = Math.max(0, Math.min(this.data.byteLength, Atomics.load(this.ctrl, 1)));
        const copy = new Uint8Array(len);
        copy.set(this.data.subarray(0, len));
        const eofAfter = Atomics.load(this.ctrl, 2) === 1;

        Atomics.store(this.ctrl, 1, 0);
        const targetState = eofAfter ? STDIN_STATE.EOF : STDIN_STATE.IDLE;
        const prev = Atomics.compareExchange(
          this.ctrl,
          0,
          STDIN_STATE.LOCKED,
          targetState,
        );
        Atomics.notify(this.ctrl, 0);

        if (prev !== STDIN_STATE.LOCKED && Atomics.load(this.ctrl, 0) === STDIN_STATE.ABORTED) {
          this.aborted = true;
          this.queuedLines.length = 0;
          this.partialLine = '';
          return null;
        }

        const decoded = this.decoder.decode(copy, { stream: !eofAfter });
        this.partialLine += decoded;

        const parts = this.partialLine.split('\n');
        this.partialLine = parts.pop() ?? '';
        for (const part of parts) {
          this.queuedLines.push(part.endsWith('\r') ? part.slice(0, -1) : part);
        }

        if (eofAfter) {
          this.eofReached = true;
          if (this.partialLine.length > 0) {
            const rem = this.partialLine.endsWith('\r')
              ? this.partialLine.slice(0, -1)
              : this.partialLine;
            this.queuedLines.push(rem);
            this.partialLine = '';
          }
        }

        if (this.queuedLines.length > 0) {
          return this.queuedLines.shift() ?? null;
        }
        if (this.eofReached) {
          return null;
        }
        continue;
      }

      if (state === STDIN_STATE.LOCKED) {
        Atomics.wait(this.ctrl, 0, STDIN_STATE.LOCKED, 10);
        continue;
      }

      if (state === STDIN_STATE.IDLE) {
        if (
          Atomics.compareExchange(
            this.ctrl,
            0,
            STDIN_STATE.IDLE,
            STDIN_STATE.WAITING_FOR_INPUT,
          ) !== STDIN_STATE.IDLE
        ) {
          continue;
        }
      }

      this.onWaitingChange?.(true);
      try {
        Atomics.wait(this.ctrl, 0, STDIN_STATE.WAITING_FOR_INPUT);
      } finally {
        this.onWaitingChange?.(false);
      }
    }
  }
}
