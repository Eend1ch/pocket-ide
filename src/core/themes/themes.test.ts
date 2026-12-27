import { describe, expect, it } from 'vitest';
import { BUILTIN_THEMES, DEFAULT_THEME_ID } from './builtins';
import { compositeOver, contrastRatio, pickContrastingForeground } from './contrast';
import {
  buildThemeSnapshot,
  exportThemeJson,
  resolveActiveTheme,
  tokensToCssVars,
  validateCustomThemeJson,
} from './registry';
import { SYNTAX_TOKEN_KEYS } from './types';

describe('built-in themes', () => {
  it('provides 5 unique built-in themes with dark and light variants', () => {
    expect(BUILTIN_THEMES).toHaveLength(5);
    const ids = new Set(BUILTIN_THEMES.map((t) => t.id));
    expect(ids.size).toBe(5);
    expect(ids.has(DEFAULT_THEME_ID)).toBe(true);
  });

  for (const theme of BUILTIN_THEMES) {
    for (const variant of ['dark', 'light'] as const) {
      it(`${theme.id} (${variant}) passes WCAG AA (>= 4.5:1) across all 6 surfaces, soft tints, fg fills, syntax, and >= 3:1 borders`, () => {
        const tokens = theme[variant];
        const allSurfaces = [
          tokens.bgPrimary,
          tokens.bgElevated,
          tokens.bgSurfaceSecondary,
          tokens.bgHeader,
          tokens.bgControl,
          tokens.bgControlHover,
        ];

        for (const bg of allSurfaces) {
          expect(
            contrastRatio(tokens.textPrimary, bg),
            `${theme.id}.${variant}.textPrimary on ${bg}`,
          ).toBeGreaterThanOrEqual(4.5);

          expect(
            contrastRatio(tokens.textSecondary, bg),
            `${theme.id}.${variant}.textSecondary on ${bg}`,
          ).toBeGreaterThanOrEqual(4.5);

          expect(
            contrastRatio(tokens.textMuted, bg),
            `${theme.id}.${variant}.textMuted on ${bg}`,
          ).toBeGreaterThanOrEqual(4.5);
        }

        const softAlpha = variant === 'dark' ? 0.14 : 0.1;
        for (const semantic of ['accent', 'colorEmerald', 'colorAmber', 'colorCrimson'] as const) {
          for (const bg of [
            tokens.bgPrimary,
            tokens.bgElevated,
            tokens.bgSurfaceSecondary,
            tokens.bgControl,
          ]) {
            expect(
              contrastRatio(tokens[semantic], bg),
              `${theme.id}.${variant}.${semantic} on ${bg}`,
            ).toBeGreaterThanOrEqual(4.5);

            const compositedSoft = compositeOver(tokens[semantic], bg, softAlpha);
            expect(
              contrastRatio(tokens[semantic], compositedSoft),
              `${theme.id}.${variant}.${semantic} on soft/${bg} (${compositedSoft})`,
            ).toBeGreaterThanOrEqual(4.5);
          }

          const fg = pickContrastingForeground(tokens[semantic]);
          expect(
            contrastRatio(fg, tokens[semantic]),
            `${theme.id}.${variant}.fg(${fg}) on ${semantic}`,
          ).toBeGreaterThanOrEqual(4.5);
        }

        for (const synKey of SYNTAX_TOKEN_KEYS) {
          for (const bg of [tokens.bgPrimary, tokens.bgElevated, tokens.bgSurfaceSecondary]) {
            expect(
              contrastRatio(tokens[synKey], bg),
              `${theme.id}.${variant}.${synKey} on ${bg}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }

        for (const bg of [tokens.bgPrimary, tokens.bgElevated, tokens.bgSurfaceSecondary]) {
          expect(
            contrastRatio(tokens.borderStrong, bg),
            `${theme.id}.${variant}.borderStrong on ${bg}`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      });
    }
  }
});

describe('custom theme schema validation', () => {
  it('validates exported built-in JSON round-trip cleanly', () => {
    const base = BUILTIN_THEMES[0];
    const json = exportThemeJson(base);
    const result = validateCustomThemeJson(json);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.theme.id).toBe(base.id);
      expect(result.theme.name).toBe(base.name);
      expect(result.theme.custom).toBe(true);
      expect(result.theme.dark).toEqual(base.dark);
      expect(result.theme.light).toEqual(base.light);
    }
  });

  it('rejects malformed JSON strings', () => {
    const res = validateCustomThemeJson('{not-valid-json');
    expect(res.ok).toBe(false);
  });

  it('rejects missing name or non-hex color values', () => {
    const baseJson = JSON.parse(exportThemeJson(BUILTIN_THEMES[0])) as Record<string, unknown>;
    const withoutName = { ...baseJson, name: '   ' };
    expect(validateCustomThemeJson(withoutName).ok).toBe(false);

    const badHex = structuredClone(baseJson) as {
      name: string;
      dark: Record<string, string>;
      light: Record<string, string>;
    };
    badHex.dark.synKeyword = 'blue';
    const badHexRes = validateCustomThemeJson(badHex);
    expect(badHexRes.ok).toBe(false);
    if (!badHexRes.ok) {
      expect(badHexRes.error).toContain('dark.synKeyword');
    }
  });

  it('builds complete pre-paint snapshots with opaque header and semantic fg tokens', () => {
    const theme = resolveActiveTheme('forge-umber');
    const vars = tokensToCssVars(theme.dark, 'dark');
    expect(vars['--bg-primary']).toBe(theme.dark.bgPrimary);
    expect(vars['--bg-header']).toBe(theme.dark.bgHeader);
    expect(vars['--syn-keyword']).toBe(theme.dark.synKeyword);
    expect(vars['--editor-selection']).toContain('rgba(');
    expect(vars['--accent-fg']).toMatch(/^#[0-9A-F]{6}$/);
    expect(vars['--danger-fg']).toMatch(/^#[0-9A-F]{6}$/);
    expect(vars['--emerald-fg']).toMatch(/^#[0-9A-F]{6}$/);
    expect(vars['--amber-fg']).toMatch(/^#[0-9A-F]{6}$/);

    const snapshot = buildThemeSnapshot(theme, 'system');
    expect(snapshot.themeId).toBe('forge-umber');
    expect(snapshot.darkVars['--syn-string']).toBe(theme.dark.synString);
    expect(snapshot.lightVars['--syn-string']).toBe(theme.light.synString);
  });
});
