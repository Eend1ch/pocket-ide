import { get } from 'svelte/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOCALE_DICTIONARIES,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  detectInitialLocale,
  isTranslationKey,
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

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

const REQUIRED_PHASE1_KEYS: readonly TranslationKey[] = [
  'common.cancel',
  'common.save',
  'common.create',
  'common.rename',
  'common.move',
  'common.delete',
  'common.close',
  'common.confirm',
  'common.export',
  'common.import',
  'common.back',
  'common.search',
  'common.loading',
  'common.error',
  'home.title',
  'home.newProject',
  'home.importFiles',
  'home.exportAll',
  'home.settings',
  'home.emptyTitle',
  'home.emptyDesc',
  'home.filesCount',
  'home.updatedAt',
  'home.openProject',
  'home.deleteProject',
  'home.deleteProjectConfirm',
  'home.renameProject',
  'home.projectName',
  'home.projectNamePlaceholder',
  'home.chooseTemplate',
  'home.exportAllSuccess',
  'home.importSuccess',
  'templates.web.name',
  'templates.web.desc',
  'templates.typescript.name',
  'templates.typescript.desc',
  'templates.python.name',
  'templates.python.desc',
  'templates.cppConsole.name',
  'templates.cppConsole.desc',
  'templates.cppMulti.name',
  'templates.cppMulti.desc',
  'templates.empty.name',
  'templates.empty.desc',
  'workspace.tabs.code',
  'workspace.tabs.output',
  'workspace.tabs.preview',
  'workspace.tabs.memory',
  'workspace.run',
  'workspace.stop',
  'workspace.saved',
  'workspace.saving',
  'workspace.noFileOpen',
  'workspace.openFiles',
  'workspace.quickOpen',
  'workspace.placeholderOutput',
  'workspace.placeholderPreview',
  'workspace.placeholderMemory',
  'files.title',
  'files.newFile',
  'files.newFolder',
  'files.importIntoProject',
  'files.exportProject',
  'files.exportFile',
  'files.rename',
  'files.move',
  'files.delete',
  'files.namePrompt',
  'files.movePrompt',
  'files.deleteConfirm',
  'files.empty',
  'files.quickOpenTitle',
  'files.quickOpenPlaceholder',
  'files.quickOpenEmpty',
  'files.pathInvalid',
  'editor.findPlaceholder',
  'editor.fontSizeLabel',
  'editor.binaryNotice',
  'accessory.undo',
  'accessory.redo',
  'accessory.tab',
  'accessory.snippets',
  'accessory.next',
  'accessory.arrowLeft',
  'accessory.arrowRight',
  'accessory.arrowUp',
  'accessory.arrowDown',
  'accessory.snippet.for',
  'accessory.snippet.if',
  'accessory.snippet.while',
  'accessory.snippet.function',
  'accessory.snippet.class',
  'accessory.snippet.print',
  'settings.title',
  'settings.tabs.general',
  'settings.tabs.storage',
  'settings.language',
  'settings.theme',
  'settings.fontSize',
  'settings.accessoryMode',
  'settings.accessoryMode.auto',
  'settings.accessoryMode.always',
  'settings.accessoryMode.never',
  'settings.storageComingSoon',
];

const REQUIRED_PHASE2_KEYS: readonly TranslationKey[] = [
  'preview.refresh',
  'preview.fullscreen',
  'preview.exitFullscreen',
  'preview.loading',
  'preview.empty',
  'preview.consoleForwarded',
  'console.title',
  'console.clear',
  'console.running',
  'console.idle',
  'console.exitCode',
  'console.stopped',
  'console.empty',
  'console.stdinToggle',
  'console.stdinPresets',
  'console.stdinBufferLabel',
  'console.stdinBufferPlaceholder',
  'console.stdinPromptPlaceholder',
  'console.stdinSend',
  'console.stdinEof',
  'console.stdinWaiting',
  'console.diagnosticsCount',
  'engine.downloading',
  'engine.progressMb',
  'engine.installing',
  'engine.ready',
  'engine.web.name',
  'engine.typescript.name',
  'engine.python.name',
  'engine.cpp.name',
];

const REQUIRED_PHASE3_KEYS: readonly TranslationKey[] = [
  'engine.downloadSkeletonTitle',
  'engine.downloadOfflineHint',
  'console.stdinActiveHint',
];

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

  it('contains all required Phase 1, Phase 2, and Phase 3 keys across en, ru, and uk', () => {
    for (const key of [
      ...REQUIRED_PHASE1_KEYS,
      ...REQUIRED_PHASE2_KEYS,
      ...REQUIRED_PHASE3_KEYS,
    ]) {
      expect(Object.prototype.hasOwnProperty.call(en, key), `en missing ${key}`).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(ru, key), `ru missing ${key}`).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(uk, key), `uk missing ${key}`).toBe(true);
    }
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

  it('keeps interpolation placeholders identical across en, ru, and uk', () => {
    for (const key of Object.keys(en) as TranslationKey[]) {
      const enPlaceholders = extractPlaceholders(en[key]);
      expect(extractPlaceholders(ru[key]), `ru.${key} placeholders`).toEqual(enPlaceholders);
      expect(extractPlaceholders(uk[key]), `uk.${key} placeholders`).toEqual(enPlaceholders);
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

    expect(translate('en', 'home.filesCount', { count: 4 })).toBe('Files: 4');
    expect(translate('ru', 'home.deleteProjectConfirm', { name: 'demo' })).toContain('«demo»');
    expect(translate('uk', 'files.deleteConfirm', { path: 'src/main.cpp' })).toContain(
      '«src/main.cpp»',
    );
    expect(translate('en', 'editor.fontSizeLabel', { size: 15 })).toContain('15');
    expect(translate('uk', 'editor.binaryNotice', { size: '12 KB' })).toContain('12 KB');

    expect(translate('en', 'console.exitCode', { code: 0 })).toContain('0');
    expect(translate('ru', 'console.diagnosticsCount', { count: 3 })).toContain('3');
    expect(translate('uk', 'engine.downloading', { name: 'TypeScript (esbuild)' })).toContain(
      'TypeScript (esbuild)',
    );
    expect(translate('en', 'engine.progressMb', { loaded: '4.2', total: '13.4' })).toBe(
      '4.2 / 13.4 MB',
    );
    expect(translate('ru', 'engine.ready', { name: 'Python' })).toContain('Python');

    expect(translate('en', 'engine.downloadSkeletonTitle')).toBe('Preparing runtime');
    expect(translate('en', 'engine.downloadOfflineHint')).toBe(
      'Cached on device for offline reuse after this download.',
    );
    expect(translate('en', 'console.stdinActiveHint')).toBe(
      'Program is paused waiting for a line of input',
    );
    expect(translate('ru', 'engine.downloadSkeletonTitle').length).toBeGreaterThan(0);
    expect(translate('uk', 'console.stdinActiveHint').length).toBeGreaterThan(0);
  });

  it('preserves unmatched placeholders safely without throwing', () => {
    expect(translate('en', 'phase.readinessCount', { ready: 1 })).toBe(
      '1 of {total} checks active',
    );
    expect(translate('en', 'phase.readinessCount')).toBe(
      '{ready} of {total} checks active',
    );
  });

  it('validates dynamic translation keys with isTranslationKey', () => {
    expect(isTranslationKey('templates.web.name')).toBe(true);
    expect(isTranslationKey('settings.storageComingSoon')).toBe(true);
    expect(isTranslationKey('nonexistent.key')).toBe(false);
    expect(isTranslationKey('toString')).toBe(false);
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
