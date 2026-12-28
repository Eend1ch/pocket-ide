import { describe, expect, it } from 'vitest';
import {
  DIGITS_ROW,
  EN_LETTER_ROWS,
  RU_LETTER_ROWS,
  SYMBOLS_PAGE_ROWS,
  UK_LETTER_ROWS,
  getKeyboardSymbolsForLang,
  getLayoutShortLabel,
  getLetterRowsForLayout,
  nextShiftState,
  resolveKeyChar,
} from './layouts';

describe('keyboard layouts', () => {
  it('defines standard iPhone QWERTY and ЙЦУКЕН row proportions', () => {
    expect(DIGITS_ROW.map((k) => k.label)).toEqual([
      '1', '2', '3', '4', '5', '6', '7', '8', '9', '0',
    ]);
    expect(EN_LETTER_ROWS.map((r) => r.length)).toEqual([10, 9, 7]);
    expect(RU_LETTER_ROWS.map((r) => r.length)).toEqual([11, 11, 9]);
    expect(UK_LETTER_ROWS.map((r) => r.length)).toEqual([11, 11, 9]);
    expect(SYMBOLS_PAGE_ROWS.map((r) => r.length)).toEqual([10, 9, 7]);

    expect(getLetterRowsForLayout('en')).toBe(EN_LETTER_ROWS);
    expect(getLetterRowsForLayout('ru')).toBe(RU_LETTER_ROWS);
    expect(getLetterRowsForLayout('uk')).toBe(UK_LETTER_ROWS);

    expect(getKeyboardSymbolsForLang('python')).toHaveLength(10);
    expect(getKeyboardSymbolsForLang('cpp')).toHaveLength(10);
    expect(getKeyboardSymbolsForLang('unknown')).toHaveLength(10);

    for (const rows of [EN_LETTER_ROWS, RU_LETTER_ROWS, UK_LETTER_ROWS]) {
      const labels = rows.flat().map((k) => k.label);
      expect(new Set(labels).size).toBe(labels.length);
    }

    const ruFlat = RU_LETTER_ROWS.flat();
    expect(ruFlat.find((k) => k.label === 'е')?.variants).toContain('ё');
    expect(ruFlat.find((k) => k.label === 'х')?.variants).toContain('ъ');
    const ukFlat = UK_LETTER_ROWS.flat();
    expect(ukFlat.find((k) => k.label === 'г')?.variants).toContain('ґ');
    expect(ukFlat.find((k) => k.label === 'і')?.variants).toContain('ї');
  });

  it('cycles shift state with single tap and double tap caps lock', () => {
    const first = nextShiftState('off', 1000, 0);
    expect(first.state).toBe('once');

    const caps = nextShiftState(first.state, 1200, first.lastTapMs);
    expect(caps.state).toBe('caps');

    const offFromCaps = nextShiftState(caps.state, 1300, caps.lastTapMs);
    expect(offFromCaps.state).toBe('off');

    const onceAgain = nextShiftState('off', 2000, 0);
    const offFromSlowTap = nextShiftState(onceAgain.state, 2600, onceAgain.lastTapMs);
    expect(offFromSlowTap.state).toBe('off');
  });

  it('resolves key characters and layout labels', () => {
    expect(resolveKeyChar('q', 'off')).toBe('q');
    expect(resolveKeyChar('q', 'once')).toBe('Q');
    expect(resolveKeyChar('я', 'caps')).toBe('Я');
    expect(getLayoutShortLabel('en')).toBe('EN');
    expect(getLayoutShortLabel('ru')).toBe('RU');
    expect(getLayoutShortLabel('uk')).toBe('UK');
  });
});
