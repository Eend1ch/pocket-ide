export interface StreamCoalescerOptions {
  intervalMs?: number;
  maxPendingChars?: number;
  now?: () => number;
}

export interface StreamCoalescer {
  push(chunk: string): void;
  flush(): void;
  hasPending(): boolean;
}

/**
 * Coalesces high-frequency worker stdout/stderr chunks so tight print loops
 * cannot saturate postMessage while keeping the very first output chunk instant.
 */
export function createStreamCoalescer(
  emit: (chunk: string) => void,
  options: StreamCoalescerOptions = {},
): StreamCoalescer {
  const intervalMs = options.intervalMs ?? 16;
  const maxPendingChars = options.maxPendingChars ?? 32_768;
  const now = options.now ?? (() => Date.now());

  let pending = '';
  let lastEmitMs = 0;
  let hasEmitted = false;

  function flush(): void {
    if (pending.length === 0) return;
    const out = pending;
    pending = '';
    lastEmitMs = now();
    hasEmitted = true;
    emit(out);
  }

  return {
    push(chunk: string): void {
      if (!chunk) return;
      if (!hasEmitted && pending.length === 0) {
        lastEmitMs = now();
        hasEmitted = true;
        emit(chunk);
        return;
      }

      pending += chunk;
      if (pending.length > maxPendingChars) {
        pending = pending.slice(-maxPendingChars);
      }

      if (now() - lastEmitMs >= intervalMs) {
        flush();
      }
    },

    flush,

    hasPending(): boolean {
      return pending.length > 0;
    },
  };
}
