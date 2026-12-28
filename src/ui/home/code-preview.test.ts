import { describe, expect, it } from 'vitest';
import { extractCodePreviewLines, highlightPreviewLine } from './code-preview';

describe('extractCodePreviewLines', () => {
  it('skips blank lines, strips shared indent, and caps at maxLines', () => {
    const source = '\n\n    def greet(name):\n        return f"hi {name}"\n\n    x = 42\n    y = 99\n';
    expect(extractCodePreviewLines(source, 3)).toEqual([
      'def greet(name):',
      '    return f"hi {name}"',
      'x = 42',
    ]);
  });

  it('truncates long lines cleanly with ellipsis', () => {
    const longLine = `const msg = "${'a'.repeat(80)}";`;
    const [line] = extractCodePreviewLines(longLine, 1);
    expect(line).toBeDefined();
    expect(line!.length).toBeLessThanOrEqual(64);
    expect(line!.endsWith('…')).toBe(true);
  });

  it('returns empty array for empty or whitespace input', () => {
    expect(extractCodePreviewLines('   \n\t\n  ', 3)).toEqual([]);
  });
});

describe('highlightPreviewLine', () => {
  it('tokenizes Python keywords, calls, strings, numbers, and comments', () => {
    expect(highlightPreviewLine('def solve(n): # fast', 'python')).toEqual([
      { kind: 'keyword', text: 'def' },
      { kind: 'plain', text: ' ' },
      { kind: 'func', text: 'solve' },
      { kind: 'plain', text: '(n): ' },
      { kind: 'comment', text: '# fast' },
    ]);

    expect(highlightPreviewLine('x = 42; msg = "ok"', 'python')).toEqual([
      { kind: 'plain', text: 'x = ' },
      { kind: 'number', text: '42' },
      { kind: 'plain', text: '; msg = ' },
      { kind: 'string', text: '"ok"' },
    ]);
  });

  it('tokenizes C++ preprocessor directives and keywords', () => {
    const tokens = highlightPreviewLine('#include <iostream> // io', 'cpp');
    expect(tokens[0]).toEqual({ kind: 'keyword', text: '#include' });
    expect(tokens[tokens.length - 1]).toEqual({ kind: 'comment', text: '// io' });
  });

  it('tokenizes HTML tags and attributes', () => {
    const tokens = highlightPreviewLine('<div class="card">hi</div>', 'web');
    expect(tokens[0]).toEqual({ kind: 'plain', text: '<' });
    expect(tokens[1]).toEqual({ kind: 'keyword', text: 'div' });
    expect(tokens.some((t) => t.kind === 'string' && t.text === '"card"')).toBe(true);
  });
});
