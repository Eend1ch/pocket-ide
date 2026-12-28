import { describe, expect, it } from 'vitest';
import {
  findHomoglyphIssues,
  findWrongLayoutSuggestion,
  mapCyrillicToQwerty,
} from './cyrillic-assist';

describe('cyrillic-assist', () => {
  it('maps Cyrillic ЙЦУКЕН words to QWERTY preserving case', () => {
    expect(mapCyrillicToQwerty('зкште')).toBe('print');
    expect(mapCyrillicToQwerty('вуа')).toBe('def');
    expect(mapCyrillicToQwerty('ащк')).toBe('for');
    expect(mapCyrillicToQwerty('куегкт')).toBe('return');
    expect(mapCyrillicToQwerty('Зкште')).toBe('Print');
  });

  it('suggests wrong-layout replacements in code only and ignores comments/strings', () => {
    const code = 'зкште';
    expect(findWrongLayoutSuggestion(code, code.length, 'python')).toEqual({
      from: 0,
      to: 5,
      original: 'зкште',
      replacement: 'print',
    });

    const inComment = '# зкште';
    expect(findWrongLayoutSuggestion(inComment, inComment.length, 'python')).toBeNull();

    const inString = '"зкште"';
    expect(findWrongLayoutSuggestion(inString, inString.length, 'python')).toBeNull();

    const withKnownIdent = 'myVar = 1\nьнМфк';
    expect(
      findWrongLayoutSuggestion(withKnownIdent, withKnownIdent.length, 'javascript'),
    ).toEqual({
      from: withKnownIdent.indexOf('ьнМфк'),
      to: withKnownIdent.length,
      original: 'ьнМфк',
      replacement: 'myVar',
    });
  });

  it('detects Cyrillic homoglyphs inside code identifiers and ignores comments/strings', () => {
    const doc = '# сount\ns = "сount"\nсount = 1\nс = 2';
    const issues = findHomoglyphIssues(doc, 'python');
    expect(issues).toHaveLength(2);
    expect(issues[0]?.original).toBe('сount');
    expect(issues[0]?.fixed).toBe('count');
    expect(issues[0]?.charRanges).toEqual([
      { from: doc.lastIndexOf('сount'), to: doc.lastIndexOf('сount') + 1 },
    ]);
    expect(issues[1]?.original).toBe('с');
    expect(issues[1]?.fixed).toBe('c');
  });
});
