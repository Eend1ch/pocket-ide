export type Locale = 'en' | 'ru' | 'uk';

export type TranslationParams = Record<string, string | number>;

export interface TranslationDict {
  'app.name': string;
  'app.tagline': string;
  'app.headline': string;
  'app.description': string;

  'phase.badge': string;
  'phase.statusLabel': string;
  'phase.ready': string;
  'phase.initializing': string;
  'phase.attention': string;
  'phase.summaryReady': string;
  'phase.summaryPending': string;
  'phase.summaryUnsupported': string;
  'phase.readinessCount': string;

  'coi.label': string;
  'coi.state.isolated': string;
  'coi.state.reloading': string;
  'coi.state.pending': string;
  'coi.state.unsupported': string;
  'coi.detail.isolated': string;
  'coi.detail.reloading': string;
  'coi.detail.pending': string;
  'coi.detail.unsupported': string;
  'coi.errorDetail': string;

  'sab.label': string;
  'sab.ready': string;
  'sab.unavailable': string;
  'sab.detail.ready': string;
  'sab.detail.unavailable': string;

  'sw.label': string;
  'sw.active': string;
  'sw.registering': string;
  'sw.detail.active': string;
  'sw.detail.registering': string;

  'offline.label': string;
  'offline.badgeReady': string;
  'offline.online': string;
  'offline.offline': string;
  'offline.detail.online': string;
  'offline.detail.offline': string;

  'arch.sectionTitle': string;
  'arch.storage.title': string;
  'arch.storage.desc': string;
  'arch.engines.title': string;
  'arch.engines.desc': string;
  'arch.visualizer.title': string;
  'arch.visualizer.desc': string;

  'language.label': string;
  'language.en': string;
  'language.ru': string;
  'language.uk': string;
  'language.short.en': string;
  'language.short.ru': string;
  'language.short.uk': string;

  'theme.label': string;
  'theme.system': string;
  'theme.dark': string;
  'theme.light': string;
}

export type TranslationKey = keyof TranslationDict;
