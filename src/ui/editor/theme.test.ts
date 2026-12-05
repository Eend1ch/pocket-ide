import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FONT_SIZE,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  clampFontSize,
  createEditorTheme,
} from './theme';

describe('editor theme', () => {
  it('clamps font size between 11 and 24 and handles invalid numbers', () => {
    expect(MIN_FONT_SIZE).toBe(11);
    expect(MAX_FONT_SIZE).toBe(24);
    expect(clampFontSize(8)).toBe(11);
    expect(clampFontSize(11)).toBe(11);
    expect(clampFontSize(15.6)).toBe(16);
    expect(clampFontSize(24)).toBe(24);
    expect(clampFontSize(40)).toBe(24);
    expect(clampFontSize(Number.NaN)).toBe(DEFAULT_FONT_SIZE);
  });

  it('builds valid CodeMirror extensions for dark and light themes', () => {
    const darkExt = createEditorTheme('dark', 14);
    const lightExt = createEditorTheme('light', 16);

    const darkState = EditorState.create({ doc: 'const x = 1;', extensions: [darkExt] });
    const lightState = EditorState.create({ doc: 'const x = 1;', extensions: [lightExt] });

    expect(darkState.doc.toString()).toBe('const x = 1;');
    expect(lightState.doc.toString()).toBe('const x = 1;');
  });
});
