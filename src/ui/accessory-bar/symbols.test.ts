import { describe, expect, it } from 'vitest';
import { BASE_SYMBOL_LABELS, getSymbolsForLang, type SymbolButton } from './symbols';

function labelsOf(buttons: SymbolButton[]): string[] {
  return buttons.map((b) => b.label);
}

function findSymbol(buttons: SymbolButton[], label: string): SymbolButton | undefined {
  return buttons.find((b) => b.label === label);
}

describe('accessory bar symbols', () => {
  it('includes all common base symbols for every supported language', () => {
    for (const lang of ['cpp', 'python', 'typescript', 'web', 'javascript', 'css', 'text']) {
      const symbols = getSymbolsForLang(lang);
      const labels = labelsOf(symbols);
      for (const base of BASE_SYMBOL_LABELS) {
        expect(labels, `${lang} should include ${base}`).toContain(base);
      }
    }
  });

  it('uses 4-space Tab for python and 2-space Tab for other languages', () => {
    expect(findSymbol(getSymbolsForLang('python'), 'Tab')?.insert).toBe('    ');
    expect(findSymbol(getSymbolsForLang('cpp'), 'Tab')?.insert).toBe('  ');
    expect(findSymbol(getSymbolsForLang('typescript'), 'Tab')?.insert).toBe('  ');
    expect(findSymbol(getSymbolsForLang('web'), 'Tab')?.insert).toBe('  ');
  });

  it('prioritizes C++ operators ::, ->, <<, &, *', () => {
    const cpp = getSymbolsForLang('cpp');
    const labels = labelsOf(cpp);
    for (const op of ['::', '->', '<<', '&', '*']) {
      expect(labels).toContain(op);
    }
    expect(labels.indexOf('::')).toBeLessThan(labels.indexOf('#'));
    expect(labels.indexOf('->')).toBeLessThan(labels.indexOf('#'));
    expect(labels.indexOf('<<')).toBeLessThan(labels.indexOf('#'));
  });

  it('emphasizes Python syntax symbols :, _, #, ->', () => {
    const py = getSymbolsForLang('python');
    const labels = labelsOf(py);
    for (const tok of [':', '_', '#', '->', '(', ')', '[', ']', '{', '}', '=', '"', "'"]) {
      expect(labels).toContain(tok);
    }
    expect(labels.indexOf(':')).toBeLessThan(labels.indexOf(';'));
    expect(labels.indexOf('_')).toBeLessThan(labels.indexOf(';'));
    expect(labels.indexOf('#')).toBeLessThan(labels.indexOf(';'));
  });

  it('prioritizes TypeScript and Web symbols <, >, /, =, ", {, }, (, ), ;, =>', () => {
    for (const lang of ['typescript', 'web'] as const) {
      const labels = labelsOf(getSymbolsForLang(lang));
      for (const tok of ['<', '>', '/', '=', '"', '{', '}', '(', ')', ';', '=>']) {
        expect(labels, `${lang} missing ${tok}`).toContain(tok);
      }
      expect(labels.indexOf('<')).toBeLessThan(labels.indexOf('-'));
      expect(labels.indexOf('=>')).toBeLessThan(labels.indexOf('-'));
    }
  });

  it('provides expected long-press variants for delimiters and operators', () => {
    const symbols = getSymbolsForLang('cpp');

    expect(findSymbol(symbols, '{')?.variants?.map((v) => v.insert)).toEqual(['{}', '{', '}']);
    expect(findSymbol(symbols, '(')?.variants?.map((v) => v.insert)).toEqual(['()', '(', ')']);
    expect(findSymbol(symbols, '[')?.variants?.map((v) => v.insert)).toEqual(['[]', '[', ']']);
    expect(findSymbol(symbols, '=')?.variants?.map((v) => v.insert)).toEqual([
      '==',
      '!=',
      '=>',
      '<=',
      '>=',
      '===',
    ]);
    expect(findSymbol(symbols, '"')?.variants?.map((v) => v.insert)).toEqual([
      '""',
      '"',
      "'",
      '`',
    ]);
    expect(findSymbol(symbols, '<')?.variants?.map((v) => v.insert)).toEqual([
      '<<',
      '<=',
      '<>',
      '<',
    ]);
    expect(findSymbol(symbols, '-')?.variants?.map((v) => v.insert)).toEqual([
      '->',
      '--',
      '-=',
      '-',
    ]);
  });

  it('includes expanded mobile punctuation (comma, backslash, bang) in all language bars', () => {
    for (const lang of ['cpp', 'python', 'typescript', 'web', 'javascript', 'css', 'text']) {
      const labels = labelsOf(getSymbolsForLang(lang));
      for (const extra of [',', '!', '\\']) {
        expect(labels, `${lang} missing ${extra}`).toContain(extra);
      }
    }
    expect(labelsOf(getSymbolsForLang('typescript'))).toContain('`');
    expect(labelsOf(getSymbolsForLang('typescript'))).toContain('$');
  });

  it('returns fresh defensive copies across calls and handles language aliases', () => {
    const a = getSymbolsForLang('c++');
    const b = getSymbolsForLang('cpp');
    expect(a).toEqual(b);

    a[0]!.insert = 'mutated';
    expect(getSymbolsForLang('cpp')[0]!.insert).not.toBe('mutated');
  });

  it('includes every ASCII code symbol in all language bars', () => {
    const allAscii = [
      '{', '}', '(', ')', '[', ']', '<', '>', '=', '"', "'", '`', ':', ';', ',', '.',
      '-', '+', '*', '/', '%', '&', '|', '^', '~', '!', '?', '_', '#', '@', '$', '\\',
    ];
    for (const lang of ['cpp', 'python', 'typescript', 'web', 'javascript', 'css', 'text']) {
      const labels = labelsOf(getSymbolsForLang(lang));
      for (const sym of allAscii) {
        expect(labels, `${lang} missing ASCII symbol ${sym}`).toContain(sym);
      }
    }
  });
});
