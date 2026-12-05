import { get } from 'svelte/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOCALE_DICTIONARIES,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  detectInitialLocale,
  localeStore,
  setLocale,
  t,
  translate,
} from './index';
import { en } from './locales/en';
import { ru } from './locales/ru';
import { uk } from './locales/uk';
import type { TranslationKey } from './types';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localeStore.set('en');
});

describe('i18n translation dictionaries', () => {
  it('supports en, ru, and uk locales', () => {
    expect(SUPPORTED_LOCALES).toEqual(['en', 'ru', 'uk']);
    expect(Object.keys(LOCALE_DICTIONARIES).sort()).toEqual(['en', 'ru', 'uk']);
  });

  it('has 100% identical key sets across en, ru, and uk', () => {
    const enKeys = Object.keys(en).sort();
    const ruKeys = Object.keys(ru).sort();
    const ukKeys = Object.keys(uk).sort();

    expect(enKeys.length).toBeGreaterThan(0);
    expect(ruKeys).toEqual(enKeys);
    expect(ukKeys).toEqual(enKeys);
  });

  it('contains only non-empty trimmed strings across all locales', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dict = LOCALE_DICTIONARIES[locale];
      for (const [key, value] of Object.entries(dict)) {
        expect(typeof value, `${locale}.${key} should be a string`).toBe('string');
        expect(value.trim().length, `${locale}.${key} should be non-empty`).toBeGreaterThan(0);
      }
    }
  });

  it('keeps native language names consistent across all locales', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(translate(locale, 'language.en')).toBe('English');
      expect(translate(locale, 'language.ru')).toBe('Русский');
      expect(translate(locale, 'language.uk')).toBe('Українська');
    }
  });
});

describe('translate & derived t store', () => {
  it('interpolates parameters cleanly in all locales', () => {
    expect(
      translate('en', 'phase.readinessCount', { ready: 2, total: 3 }),
    ).toBe('2 of 3 checks active');
    expect(
      translate('ru', 'phase.readinessCount', { ready: 2, total: 3 }),
    ).toBe('Активно проверок: 2 из 3');
    expect(
      translate('uk', 'phase.readinessCount', { ready: 2, total: 3 }),
    ).toBe('Активно перевірок: 2 із 3');

    expect(
      translate('en', 'coi.errorDetail', { message: 'Blocked by policy' }),
    ).toBe('Isolation error: Blocked by policy');
  });

  it('preserves unmatched placeholders safely without throwing', () => {
    expect(translate('en', 'phase.readinessCount', { ready: 1 })).toBe(
      '1 of {total} checks active',
    );
    expect(translate('en', 'phase.readinessCount')).toBe(
      '{ready} of {total} checks active',
    );
  });

  it('updates derived t store when setLocale is called', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);

    setLocale('uk');
    expect(get(localeStore)).toBe('uk');
    expect(get(t)('phase.ready')).toBe(uk['phase.ready']);
    expect(get(t)('phase.readinessCount', { ready: 3, total: 3 })).toBe(
      'Активно перевірок: 3 із 3',
    );
    expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe('uk');

    setLocale('ru');
    expect(get(localeStore)).toBe('ru');
    expect(get(t)('phase.ready' as TranslationKey)).toBe(ru['phase.ready']);
    expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe('ru');
  });
});

describe('detectInitialLocale', () => {
  it('maps ru* -> ru, uk* -> uk, and others -> en when given explicit tags', () => {
    expect(detectInitialLocale('ru')).toBe('ru');
    expect(detectInitialLocale('ru-RU')).toBe('ru');
    expect(detectInitialLocale('RU_BY')).toBe('ru');

    expect(detectInitialLocale('uk')).toBe('uk');
    expect(detectInitialLocale('uk-UA')).toBe('uk');
    expect(detectInitialLocale('UK_UA')).toBe('uk');

    expect(detectInitialLocale('en')).toBe('en');
    expect(detectInitialLocale('en-US')).toBe('en');
    expect(detectInitialLocale('fr-FR')).toBe('en');
    expect(detectInitialLocale('de-DE')).toBe('en');
    expect(detectInitialLocale('ja-JP')).toBe('en');
    expect(detectInitialLocale('')).toBe('en');
  });

  it('maps navigator.language values when no stored locale is present', () => {
    vi.stubGlobal('localStorage', undefined);

    vi.stubGlobal('navigator', { language: 'ru-RU', languages: ['ru-RU', 'en-US'] });
    expect(detectInitialLocale()).toBe('ru');

    vi.stubGlobal('navigator', { language: 'uk-UA', languages: ['uk-UA', 'en-US'] });
    expect(detectInitialLocale()).toBe('uk');

    vi.stubGlobal('navigator', { language: 'es-ES', languages: ['es-ES'] });
    expect(detectInitialLocale()).toBe('en');

    vi.stubGlobal('navigator', { language: 'fr-FR', languages: ['fr-FR', 'uk-UA'] });
    expect(detectInitialLocale()).toBe('uk');

    vi.stubGlobal('navigator', { language: 'ru' });
    expect(detectInitialLocale()).toBe('ru');
  });

  it('prefers persisted localStorage locale over navigator language', () => {
    const storage = createMemoryStorage({ [LOCALE_STORAGE_KEY]: 'uk' });
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('navigator', { language: 'ru-RU', languages: ['ru-RU'] });

    expect(detectInitialLocale()).toBe('uk');
  });

  it('ignores invalid stored localStorage values and falls back to navigator', () => {
    const storage = createMemoryStorage({ [LOCALE_STORAGE_KEY]: 'zz' });
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('navigator', { language: 'ru-RU', languages: ['ru-RU'] });

    expect(detectInitialLocale()).toBe('ru');
  });
});
