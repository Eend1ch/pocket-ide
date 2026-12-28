import { describe, expect, it } from 'vitest';
import { createStreamCoalescer } from './stream-coalescer';

describe('createStreamCoalescer', () => {
  it('flushes the first chunk immediately, batches tight bursts, and keeps tail on overflow', () => {
    let clock = 100;
    const emitted: string[] = [];
    const coalescer = createStreamCoalescer(
      (chunk) => emitted.push(chunk),
      { intervalMs: 16, maxPendingChars: 10, now: () => clock },
    );

    coalescer.push('start\n');
    expect(emitted).toEqual(['start\n']);

    clock = 102;
    coalescer.push('1234');
    coalescer.push('5678');
    coalescer.push('ABCD');
    expect(emitted).toEqual(['start\n']);
    expect(coalescer.hasPending()).toBe(true);

    // Tail capped to last 10 chars: "345678ABCD"
    clock = 116;
    coalescer.push('!');
    expect(emitted).toEqual(['start\n', '45678ABCD!']);
    expect(coalescer.hasPending()).toBe(false);

    clock = 120;
    coalescer.push('end');
    coalescer.flush();
    expect(emitted).toEqual(['start\n', '45678ABCD!', 'end']);
  });
});
