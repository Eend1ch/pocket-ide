import type { TranslationKey } from '../i18n/types';

export type ResolvedThemeMode = 'dark' | 'light';
export type ThemePreference = 'system' | 'dark' | 'light';

export interface ThemeTokens {
  // Surfaces & borders
  bgPrimary: string;
  bgElevated: string;
  bgSurfaceSecondary: string;
  bgHeader: string;
  bgControl: string;
  bgControlHover: string;
  borderHairline: string;
  borderStrong: string;

  // Typography
  textPrimary: string;
  textSecondary: string;
  textMuted: string;

  // Brand & semantic accents
  accent: string;
  colorEmerald: string;
  colorAmber: string;
  colorCrimson: string;

  // Editor surfaces & overlays
  editorSelection: string;
  editorActiveLine: string;
  editorSelectionMatch: string;
  editorBracketBg: string;
  editorBracketOutline: string;
  editorSnippetBg: string;

  // Syntax tokens (--syn-*)
  synComment: string;
  synVariable: string;
  synOperator: string;
  synProperty: string;
  synKeyword: string;
  synKeywordControl: string;
  synString: string;
  synNumber: string;
  synMeta: string;
  synType: string;
  synFunction: string;
  synRegexp: string;
  synInvalid: string;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  descriptionKey?: TranslationKey;
  custom?: boolean;
  dark: ThemeTokens;
  light: ThemeTokens;
}

export interface ThemeSnapshot {
  themeId: string;
  modePreference: ThemePreference;
  darkVars: Record<string, string>;
  lightVars: Record<string, string>;
}

export type ThemeTokenKey = keyof ThemeTokens;

export const THEME_TOKEN_KEYS: readonly ThemeTokenKey[] = [
  'bgPrimary',
  'bgElevated',
  'bgSurfaceSecondary',
  'bgHeader',
  'bgControl',
  'bgControlHover',
  'borderHairline',
  'borderStrong',
  'textPrimary',
  'textSecondary',
  'textMuted',
  'accent',
  'colorEmerald',
  'colorAmber',
  'colorCrimson',
  'editorSelection',
  'editorActiveLine',
  'editorSelectionMatch',
  'editorBracketBg',
  'editorBracketOutline',
  'editorSnippetBg',
  'synComment',
  'synVariable',
  'synOperator',
  'synProperty',
  'synKeyword',
  'synKeywordControl',
  'synString',
  'synNumber',
  'synMeta',
  'synType',
  'synFunction',
  'synRegexp',
  'synInvalid',
] as const;

export const SYNTAX_TOKEN_KEYS: readonly ThemeTokenKey[] = [
  'synComment',
  'synVariable',
  'synOperator',
  'synProperty',
  'synKeyword',
  'synKeywordControl',
  'synString',
  'synNumber',
  'synMeta',
  'synType',
  'synFunction',
  'synRegexp',
  'synInvalid',
] as const;
