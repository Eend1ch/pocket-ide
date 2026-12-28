import { BUILTIN_THEMES, DEFAULT_THEME_ID } from './builtins';
import {
  hexToRgba,
  isValidHexColor,
  normalizeHexColor,
  pickContrastingForeground,
} from './contrast';
import {
  THEME_TOKEN_KEYS,
  type ResolvedThemeMode,
  type ThemeDefinition,
  type ThemePreference,
  type ThemeSnapshot,
  type ThemeTokens,
} from './types';

export const THEME_SNAPSHOT_STORAGE_KEY = 'pocket-ide:theme-snapshot';

const TOKEN_TO_CSS_VAR: Record<keyof ThemeTokens, string> = {
  bgPrimary: '--bg-primary',
  bgElevated: '--bg-elevated',
  bgSurfaceSecondary: '--bg-surface-secondary',
  bgHeader: '--bg-header',
  bgControl: '--bg-control',
  bgControlHover: '--bg-control-hover',
  borderHairline: '--border-hairline',
  borderStrong: '--border-strong',
  textPrimary: '--text-primary',
  textSecondary: '--text-secondary',
  textMuted: '--text-muted',
  accent: '--accent',
  colorEmerald: '--color-emerald',
  colorAmber: '--color-amber',
  colorCrimson: '--color-crimson',
  editorSelection: '--editor-selection',
  editorActiveLine: '--editor-active-line',
  editorSelectionMatch: '--editor-selection-match',
  editorBracketBg: '--editor-bracket-bg',
  editorBracketOutline: '--editor-bracket-outline',
  editorSnippetBg: '--editor-snippet-bg',
  synComment: '--syn-comment',
  synVariable: '--syn-variable',
  synOperator: '--syn-operator',
  synProperty: '--syn-property',
  synKeyword: '--syn-keyword',
  synKeywordControl: '--syn-keyword-control',
  synString: '--syn-string',
  synNumber: '--syn-number',
  synMeta: '--syn-meta',
  synType: '--syn-type',
  synFunction: '--syn-function',
  synRegexp: '--syn-regexp',
  synInvalid: '--syn-invalid',
};

export type ThemeValidationResult =
  | { ok: true; theme: ThemeDefinition }
  | { ok: false; error: string };

function validateTokensObject(
  raw: unknown,
  variantName: 'dark' | 'light',
): { ok: true; tokens: ThemeTokens } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `Missing or invalid "${variantName}" token object.` };
  }
  const obj = raw as Record<string, unknown>;
  const normalized: Partial<ThemeTokens> = {};

  for (const key of THEME_TOKEN_KEYS) {
    const val = obj[key];
    if (!isValidHexColor(val)) {
      return {
        ok: false,
        error: `Token "${variantName}.${key}" must be a #RRGGBB hex color.`,
      };
    }
    normalized[key] = normalizeHexColor(val);
  }

  return { ok: true, tokens: normalized as ThemeTokens };
}

export function sanitizeThemeId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || `custom-${Date.now()}`;
}

export function validateCustomThemeJson(raw: unknown): ThemeValidationResult {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'Theme JSON could not be parsed.' };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Theme root must be a JSON object.' };
  }

  const record = parsed as Record<string, unknown>;
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  if (!name) {
    return { ok: false, error: 'Theme "name" must be a non-empty string.' };
  }

  const rawId = typeof record.id === 'string' && record.id.trim() ? record.id : name;
  const id = sanitizeThemeId(rawId);

  const darkResult = validateTokensObject(record.dark, 'dark');
  if (!darkResult.ok) return darkResult;

  const lightResult = validateTokensObject(record.light, 'light');
  if (!lightResult.ok) return lightResult;

  return {
    ok: true,
    theme: {
      id,
      name,
      custom: true,
      dark: darkResult.tokens,
      light: lightResult.tokens,
    },
  };
}

export function getAllThemes(customThemes: readonly ThemeDefinition[] = []): ThemeDefinition[] {
  return [...BUILTIN_THEMES, ...customThemes];
}

export function resolveActiveTheme(
  themeId: string | undefined,
  customThemes: readonly ThemeDefinition[] = [],
): ThemeDefinition {
  const all = getAllThemes(customThemes);
  return (
    all.find((theme) => theme.id === themeId) ??
    all.find((theme) => theme.id === DEFAULT_THEME_ID) ??
    BUILTIN_THEMES[0]
  );
}

export function resolveThemeMode(preference: ThemePreference): ResolvedThemeMode {
  if (preference === 'dark' || preference === 'light') {
    return preference;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

export function tokensToCssVars(
  tokens: ThemeTokens,
  mode: ResolvedThemeMode,
): Record<string, string> {
  const isDark = mode === 'dark';
  const vars: Record<string, string> = {};

  for (const key of THEME_TOKEN_KEYS) {
    const cssVar = TOKEN_TO_CSS_VAR[key];
    vars[cssVar] = tokens[key];
  }

  // Solid opaque chrome, soft washes, and semantic tokens derived from core palette
  vars['--bg-header'] = tokens.bgHeader;
  vars['--accent-soft'] = hexToRgba(tokens.accent, isDark ? 0.14 : 0.1);
  vars['--accent-fg'] = pickContrastingForeground(tokens.accent);
  vars['--accent-border'] = hexToRgba(tokens.accent, isDark ? 0.36 : 0.3);

  vars['--color-emerald-dot'] = tokens.colorEmerald;
  vars['--color-emerald-soft'] = hexToRgba(tokens.colorEmerald, isDark ? 0.14 : 0.1);
  vars['--emerald-fg'] = pickContrastingForeground(tokens.colorEmerald);
  vars['--emerald-border'] = hexToRgba(tokens.colorEmerald, isDark ? 0.36 : 0.3);

  vars['--color-amber-dot'] = tokens.colorAmber;
  vars['--color-amber-soft'] = hexToRgba(tokens.colorAmber, isDark ? 0.14 : 0.1);
  vars['--amber-fg'] = pickContrastingForeground(tokens.colorAmber);
  vars['--amber-border'] = hexToRgba(tokens.colorAmber, isDark ? 0.36 : 0.3);

  vars['--color-crimson-dot'] = tokens.colorCrimson;
  vars['--color-crimson-soft'] = hexToRgba(tokens.colorCrimson, isDark ? 0.14 : 0.1);
  vars['--danger-fg'] = pickContrastingForeground(tokens.colorCrimson);
  vars['--crimson-border'] = hexToRgba(tokens.colorCrimson, isDark ? 0.36 : 0.3);

  vars['--bg-disabled'] = tokens.bgControl;
  vars['--text-disabled'] = tokens.textMuted;
  vars['--scrim'] = isDark ? 'rgba(0, 0, 0, 0.56)' : 'rgba(17, 19, 24, 0.32)';
  vars['--shimmer-highlight'] = isDark
    ? 'rgba(255, 255, 255, 0.14)'
    : 'rgba(17, 19, 24, 0.08)';
  vars['--shadow-elevated'] = isDark
    ? '0 12px 32px rgba(0, 0, 0, 0.45)'
    : '0 12px 32px rgba(17, 19, 24, 0.14)';

  vars['--editor-selection'] = hexToRgba(tokens.editorSelection, isDark ? 0.42 : 0.36);
  vars['--editor-active-line'] = hexToRgba(tokens.editorActiveLine, isDark ? 0.65 : 0.6);
  vars['--editor-selection-match'] = hexToRgba(tokens.editorSelectionMatch, isDark ? 0.36 : 0.32);
  vars['--editor-bracket-bg'] = hexToRgba(tokens.editorBracketBg, isDark ? 0.28 : 0.24);
  vars['--editor-bracket-outline'] = hexToRgba(tokens.editorBracketOutline, isDark ? 0.65 : 0.55);
  vars['--editor-snippet-bg'] = hexToRgba(tokens.editorSnippetBg, isDark ? 0.32 : 0.26);
  vars['--editor-tooltip-shadow'] = vars['--shadow-elevated'];

  vars['--border-subtle'] = tokens.borderHairline;
  vars['--primary-btn-bg'] = isDark ? '#EAE6DC' : '#1B1C1F';
  vars['--primary-btn-fg'] = isDark ? '#141517' : '#FAF8F4';
  vars['--surface-edge'] = isDark
    ? 'inset 0 1px 0 rgba(255, 255, 255, 0.055)'
    : 'inset 0 1px 0 rgba(255, 255, 255, 0.85)';
  vars['--danger'] = tokens.colorCrimson;
  vars['--danger-subtle'] = vars['--color-crimson-soft'];
  vars['--warning-accent'] = tokens.colorAmber;
  vars['--warning-subtle'] = vars['--color-amber-soft'];

  return vars;
}

export function buildThemeSnapshot(
  theme: ThemeDefinition,
  modePreference: ThemePreference,
): ThemeSnapshot {
  return {
    themeId: theme.id,
    modePreference,
    darkVars: tokensToCssVars(theme.dark, 'dark'),
    lightVars: tokensToCssVars(theme.light, 'light'),
  };
}

function syncThemeColorMeta(color: string): void {
  if (typeof document === 'undefined') return;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = color;
    document.head.appendChild(meta);
    return;
  }
  metas.forEach((meta) => {
    meta.content = color;
  });
}

export function applyThemeToDocument(
  theme: ThemeDefinition,
  modePreference: ThemePreference,
): ResolvedThemeMode {
  const resolvedMode = resolveThemeMode(modePreference);
  const snapshot = buildThemeSnapshot(theme, modePreference);
  const activeVars = resolvedMode === 'light' ? snapshot.lightVars : snapshot.darkVars;

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme-switching', 'true');
    if (modePreference === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', modePreference);
    }
    root.setAttribute('data-theme-id', theme.id);
    root.style.colorScheme = resolvedMode;
    for (const [cssVar, value] of Object.entries(activeVars)) {
      root.style.setProperty(cssVar, value);
    }
    syncThemeColorMeta(activeVars['--bg-header'] ?? activeVars['--bg-primary'] ?? '#0E0F12');
    void root.offsetHeight;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        root.removeAttribute('data-theme-switching');
      });
    } else {
      root.removeAttribute('data-theme-switching');
    }
  }

  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Best effort: storage quota or private mode failures should not break theming
    }
  }

  return resolvedMode;
}

export function exportThemeJson(theme: ThemeDefinition): string {
  return JSON.stringify(
    {
      id: theme.id,
      name: theme.name,
      dark: theme.dark,
      light: theme.light,
    },
    null,
    2,
  );
}

export function cloneThemeForCustomization(
  source: ThemeDefinition,
  customId: string,
  customName: string,
): ThemeDefinition {
  return {
    id: sanitizeThemeId(customId),
    name: customName.trim() || `${source.name} Custom`,
    custom: true,
    dark: { ...source.dark },
    light: { ...source.light },
  };
}
