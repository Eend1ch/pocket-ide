import { describe, expect, it } from 'vitest';
import {
  applyAccessoryInsert,
  computeSmartEnterIndent,
  findLineRangeAt,
  findWordRangeAt,
  normalizeSmartPunctuation,
} from './mobile-input';

describe('mobile code input helpers', () => {
  it('normalizes iOS smart quotes, dashes, and non-breaking spaces to ASCII', () => {
    const dirty = 'print(\u201CHello\u201D)\u00A0# note \u2014 check \u2018x\u2019 \u2013 y';
    expect(normalizeSmartPunctuation(dirty)).toBe("print(\"Hello\") # note -- check 'x' - y");
  });

  it('computes smart indentation on Enter for Python, C++/TS blocks, and brace pairs', () => {
    expect(computeSmartEnterIndent('def greet():', 12, 'python')).toEqual({
      insert: '\n    ',
      cursorOffset: 5,
    });

    expect(computeSmartEnterIndent('if (ok) {}', 9, 'cpp')).toEqual({
      insert: '\n  \n',
      cursorOffset: 3,
    });

    expect(computeSmartEnterIndent('  while (true) {', 16, 'typescript')).toEqual({
      insert: '\n    ',
      cursorOffset: 5,
    });

    expect(computeSmartEnterIndent('    x = 1', 9, 'python')).toEqual({
      insert: '\n    ',
      cursorOffset: 5,
    });

    expect(computeSmartEnterIndent('plain', 5, 'python')).toBeNull();
  });

  it('auto-closes pairs, wraps selections, and skips matching closers in AccessoryBar inserts', () => {
    expect(applyAccessoryInsert('foo', 3, 3, '(')).toEqual({
      from: 3,
      to: 3,
      insert: '()',
      cursorOffset: 1,
    });

    expect(applyAccessoryInsert('foo()', 4, 4, ')')).toEqual({
      from: 5,
      to: 5,
      insert: '',
      cursorOffset: 0,
    });

    expect(applyAccessoryInsert('hello', 0, 5, '"')).toEqual({
      from: 0,
      to: 5,
      insert: '"hello"',
      cursorOffset: 7,
    });

    expect(applyAccessoryInsert('let x = ', 8, 8, '""')).toEqual({
      from: 8,
      to: 8,
      insert: '""',
      cursorOffset: 1,
    });

    // Does not force-close inside non-boundary identifiers
    expect(applyAccessoryInsert('foobar', 3, 3, '(')).toEqual({
      from: 3,
      to: 3,
      insert: '(',
      cursorOffset: 1,
    });
  });

  it('finds word and full-line selection bounds accurately', () => {
    const code = 'def hello_world(arg):\n  return arg + 1';
    expect(findWordRangeAt(code, 6)).toEqual({ from: 4, to: 15 });
    expect(findWordRangeAt(code, 15)).toEqual({ from: 4, to: 15 });
    expect(findWordRangeAt(code, 20)).toEqual({ from: 19, to: 21 });
    expect(findLineRangeAt(code, 6)).toEqual({ from: 0, to: 21 });
    expect(findLineRangeAt(code, 25)).toEqual({ from: 22, to: 38 });
  });
});
