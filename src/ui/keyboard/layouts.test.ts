import { describe, expect, it } from 'vitest';
import {
  DIGITS_ROW,
  EN_LETTER_ROWS,
  SYMBOLS_PAGE_ROWS,
  getKeyboardSymbolsForLang,
  getLayoutShortLabel,
  getLetterRowsForLayout,
  nextShiftState,
  resolveKeyChar,
} from './layouts';

describe('keyboard layouts', () => {
  it('defines standard iPhone QWERTY proportions and 10-key digit/symbol rows', () => {
    expect(DIGITS_ROW.map((k) => k.label)).toEqual([
      '1', '2', '3', '4', '5', '6', '7', '8', '9', '0',
    ]);
    expect(EN_LETTER_ROWS.map((r) => r.length)).toEqual([10, 9, 7]);
    expect(SYMBOLS_PAGE_ROWS.map((r) => r.length)).toEqual([10, 9, 7]);
    expect(getLetterRowsForLayout('en')).toBe(EN_LETTER_ROWS);
    expect(getKeyboardSymbolsForLang('python')).toHaveLength(10);
    expect(getKeyboardSymbolsForLang('cpp')).toHaveLength(10);
    expect(getKeyboardSymbolsForLang('unknown')).toHaveLength(10);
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
    expect(resolveKeyChar('q', 'caps')).toBe('Q');
    expect(getLayoutShortLabel('en')).toBe('EN');
    expect(getLayoutShortLabel('ru')).toBe('RU');
    expect(getLayoutShortLabel('uk')).toBe('UK');
  });
});
