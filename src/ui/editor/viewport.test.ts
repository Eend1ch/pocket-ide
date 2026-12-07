import { describe, expect, it } from 'vitest';
import {
  KEYBOARD_HEIGHT_THRESHOLD_PX,
  computeKeyboardMetrics,
  shouldShowAccessoryBar,
} from './viewport';

describe('editor viewport helpers', () => {
  it('computes keyboardOpen and keyboardInset from visualViewport geometry', () => {
    expect(computeKeyboardMetrics(844, 844, 0)).toEqual({
      keyboardOpen: false,
      keyboardInset: 0,
    });
    expect(computeKeyboardMetrics(844, 790, 0)).toEqual({
      keyboardOpen: false,
      keyboardInset: 0,
    });
    expect(computeKeyboardMetrics(844, 844 - KEYBOARD_HEIGHT_THRESHOLD_PX, 0)).toEqual({
      keyboardOpen: true,
      keyboardInset: KEYBOARD_HEIGHT_THRESHOLD_PX,
    });
    expect(computeKeyboardMetrics(844, 520, 20)).toEqual({
      keyboardOpen: true,
      keyboardInset: 304,
    });
  });

  it('shows accessory bar in auto mode only when editor is focused and software keyboard is open', () => {
    const base = {
      mode: 'auto' as const,
      activeTab: 'code',
      hasTextFile: true,
      overlayOpen: false,
      editorFocused: false,
      keyboardOpen: false,
      hardwareKeyboardDetected: false,
    };

    expect(shouldShowAccessoryBar(base)).toBe(false);
    expect(shouldShowAccessoryBar({ ...base, editorFocused: true })).toBe(false);
    expect(shouldShowAccessoryBar({ ...base, keyboardOpen: true })).toBe(false);
    expect(
      shouldShowAccessoryBar({ ...base, editorFocused: true, keyboardOpen: true }),
    ).toBe(true);
    expect(
      shouldShowAccessoryBar({
        ...base,
        editorFocused: true,
        keyboardOpen: true,
        hardwareKeyboardDetected: true,
      }),
    ).toBe(false);
    expect(
      shouldShowAccessoryBar({
        ...base,
        editorFocused: true,
        keyboardOpen: true,
        overlayOpen: true,
      }),
    ).toBe(false);
  });

  it('respects never and always accessory bar modes cleanly', () => {
    const base = {
      activeTab: 'code',
      hasTextFile: true,
      overlayOpen: false,
      editorFocused: false,
      keyboardOpen: false,
      hardwareKeyboardDetected: false,
    };

    expect(shouldShowAccessoryBar({ ...base, mode: 'always' })).toBe(true);
    expect(
      shouldShowAccessoryBar({ ...base, mode: 'always', activeTab: 'output' }),
    ).toBe(false);
    expect(
      shouldShowAccessoryBar({
        ...base,
        mode: 'never',
        editorFocused: true,
        keyboardOpen: true,
      }),
    ).toBe(false);
  });
});
