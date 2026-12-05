import { derived, writable, type Readable, type Writable } from 'svelte/store';
import { en } from './locales/en';
import { ru } from './locales/ru';
import { uk } from './locales/uk';
import type {
  Locale,
  TranslationDict,
  TranslationKey,
  TranslationParams,
} from './types';

export type {
  Locale,
  TranslationDict,
  TranslationKey,
  TranslationParams,
} from './types';

export const LOCALE_STORAGE_KEY = 'pocket-ide:locale';

export const SUPPORTED_LOCALES = ['en', 'ru', 'uk'] as const satisfies readonly Locale[];

export const LOCALE_NATIVE_NAMES: Readonly<Record<Locale, string>> = {
  en: 'English',
  ru: 'Русский',
  uk: 'Українська',
};

export const LOCALE_DICTIONARIES: Readonly<Record<Locale, TranslationDict>> = {
  en,
  ru,
  uk,
};

export function isSupportedLocale(value: unknown): value is Locale {
  return (
    typeof value === 'string' &&
    (SUPPORTED_LOCALES as readonly string[]).includes(value)
  );
}

export function isTranslationKey(key: string): key is TranslationKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

function matchLocaleTag(tag: string): Locale | null {
  const normalized = tag.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized.startsWith('ru')) return 'ru';
  if (normalized.startsWith('uk')) return 'uk';
  if (normalized.startsWith('en')) return 'en';
  return null;
}

export function detectInitialLocale(
  languageOverride?: string | readonly string[] | null,
): Locale {
  if (languageOverride !== undefined) {
    if (languageOverride === null) return 'en';
    const tags =
      typeof languageOverride === 'string'
        ? [languageOverride]
        : languageOverride;
    for (const tag of tags) {
      const matched = matchLocaleTag(tag);
      if (matched) return matched;
    }
    return 'en';
  }

  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isSupportedLocale(stored)) {
        return stored;
      }
    } catch {
      // Ignore storage read errors in restricted contexts
    }
  }

  if (typeof navigator !== 'undefined') {
    const candidates: string[] = [];
    if (typeof navigator.language === 'string' && navigator.language.length > 0) {
      candidates.push(navigator.language);
    }
    if (Array.isArray(navigator.languages)) {
      for (const lang of navigator.languages) {
        if (typeof lang === 'string' && lang.length > 0) {
          candidates.push(lang);
        }
      }
    }
    for (const tag of candidates) {
      const matched = matchLocaleTag(tag);
      if (matched) return matched;
    }
  }

  return 'en';
}

export const localeStore: Writable<Locale> = writable<Locale>(
  detectInitialLocale(),
);

export function setLocale(next: Locale): void {
  const resolved: Locale = isSupportedLocale(next) ? next : 'en';
  localeStore.set(resolved);

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, resolved);
    } catch {
      // Ignore storage write errors in restricted contexts
    }
  }

  if (typeof document !== 'undefined') {
    document.documentElement.lang = resolved;
  }
}

export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const dict = LOCALE_DICTIONARIES[locale] ?? en;
  const template = dict[key] ?? en[key];

  if (!params) {
    return template;
  }

  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      return match;
    }
    const value = params[name];
    return value !== undefined ? String(value) : match;
  });
}

export type Translator = (
  key: TranslationKey,
  params?: TranslationParams,
) => string;

export const t: Readable<Translator> = derived(
  localeStore,
  ($locale) => (key: TranslationKey, params?: TranslationParams) =>
    translate($locale, key, params),
);
