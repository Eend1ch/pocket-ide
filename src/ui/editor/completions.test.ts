import { describe, expect, it } from 'vitest';
import { computeCompletionChips } from './completions';

describe('computeCompletionChips', () => {
  it('suggests language keywords matching the active prefix', () => {
    const doc = 'pr';
    const chips = computeCompletionChips(doc, doc.length, 'python');
    expect(chips.map((c) => c.label)).toContain('print');
    expect(chips[0]?.replaceFrom).toBe(0);
    expect(chips[0]?.replaceTo).toBe(2);
  });

  it('includes identifiers scraped from the open document and excludes exact match', () => {
    const doc = 'total_sum = 10\ntot';
    const chips = computeCompletionChips(doc, doc.length, 'python');
    expect(chips.map((c) => c.label)).toContain('total_sum');

    const exact = 'print';
    expect(computeCompletionChips(exact, exact.length, 'python').map((c) => c.label)).not.toContain(
      'print',
    );

    const midWord = 'build_sqpruares(n)';
    expect(
      computeCompletionChips(midWord, 'build_sqpr'.length, 'python').map((c) => c.label),
    ).not.toContain('build_sqpruares');
  });

  it('ranks exact-case prefixes before case-folded ones and caps results', () => {
    const doc = 'myVal = 1\nmyvar = 2\nmyva';
    const chips = computeCompletionChips(doc, doc.length, 'javascript', 2);
    expect(chips).toHaveLength(2);
    expect(chips[0]?.label).toBe('myvar');
    expect(chips[1]?.label).toBe('myVal');
  });

  it('returns empty array when cursor is not after an identifier prefix', () => {
    expect(computeCompletionChips('x = ', 4, 'python')).toEqual([]);
    expect(computeCompletionChips('', 0, 'python')).toEqual([]);
  });
});
