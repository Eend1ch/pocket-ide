import { describe, expect, it } from 'vitest';
import { ConsoleOutputBuffer } from './output-buffer';

describe('ConsoleOutputBuffer', () => {
  it('merges partial chunks per stream and caps stored lines with droppedCount', () => {
    const buffer = new ConsoleOutputBuffer(10);

    buffer.pushChunk('stdout', 'hel');
    buffer.pushChunk('stdout', 'lo\n');
    buffer.pushChunk('stdout', 'line 2\n');

    const first = buffer.flush();
    expect(first?.lines.map((l) => l.text)).toEqual(['hello', 'line 2']);
    expect(first?.droppedCount).toBe(0);

    for (let i = 0; i < 15; i += 1) {
      buffer.pushChunk('stdout', `row-${i}\n`);
    }

    const second = buffer.flush();
    expect(second?.lines).toHaveLength(10);
    expect(second?.droppedCount).toBe(7);
    expect(second?.lines[0]?.text).toBe('row-5');
    expect(second?.lines[9]?.text).toBe('row-14');

    expect(buffer.flush()).toBeNull();
    const cleared = buffer.clear();
    expect(cleared.lines).toHaveLength(0);
    expect(cleared.droppedCount).toBe(0);
  });
});
