import { describe, expect, it } from 'vitest';
import { en } from './locales/en';
import { ru } from './locales/ru';
import { uk } from './locales/uk';

const LOCALES = { en, ru, uk } as const;

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return [...new Set(matches)].sort();
}

describe('i18n locale hygiene and parity', () => {
  const enKeys = Object.keys(en).sort();

  it('keeps identical key sets and non-empty values across en, ru, and uk', () => {
    for (const [name, dict] of Object.entries(LOCALES)) {
      const keys = Object.keys(dict).sort();
      expect(keys, `${name} keys must match en`).toEqual(enKeys);

      for (const key of enKeys) {
        const value = dict[key as keyof typeof dict];
        expect(typeof value, `${name}:${key} must be string`).toBe('string');
        expect(value.trim().length, `${name}:${key} must be non-empty`).toBeGreaterThan(0);
      }
    }
  });

  it('keeps identical interpolation placeholders across en, ru, and uk', () => {
    for (const key of enKeys) {
      const expected = extractPlaceholders(en[key as keyof typeof en]);
      expect(
        extractPlaceholders(ru[key as keyof typeof ru]),
        `ru:${key} placeholders`,
      ).toEqual(expected);
      expect(
        extractPlaceholders(uk[key as keyof typeof uk]),
        `uk:${key} placeholders`,
      ).toEqual(expected);
    }
  });

  it('contains no em dashes, spaced hyphen dashes, or ASCII arrows in prose', () => {
    for (const [name, dict] of Object.entries(LOCALES)) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value, `${name}:${key} contains em dash`).not.toContain('\u2014');
        expect(value, `${name}:${key} contains " - "`).not.toContain(' - ');
        expect(value, `${name}:${key} contains "->"`).not.toContain('->');
      }
    }
  });

  it('contains no internal milestone or v1 labels in user-facing copy', () => {
    const banned = [
      /Phase 0/i,
      /Phase 5/i,
      /Фаза 0/i,
      /фазе 5/i,
      /фазі 5/i,
      /\bv1\b/i,
    ];

    for (const [name, dict] of Object.entries(LOCALES)) {
      for (const [key, value] of Object.entries(dict)) {
        for (const pattern of banned) {
          expect(value, `${name}:${key} matched ${pattern}`).not.toMatch(pattern);
        }
      }
    }
  });
});
