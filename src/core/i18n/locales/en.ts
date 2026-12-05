import type { TranslationDict } from '../types';

export const en: TranslationDict = {
  'app.name': 'PocketIDE',
  'app.tagline': 'Offline-first mobile IDE for iPhone',
  'app.headline': 'Code & inspect memory offline on iPhone',
  'app.description':
    'Runs locally in WebAssembly and Web Workers with private device storage and no cloud server.',

  'phase.badge': 'Phase 0 · Foundation',
  'phase.statusLabel': 'Runtime Readiness',
  'phase.ready': 'Environment Ready',
  'phase.initializing': 'Initializing Runtime…',
  'phase.attention': 'Limited Isolation',
  'phase.summaryReady':
    'Cross-origin isolation, shared memory, and offline caching are active.',
  'phase.summaryPending':
    'Registering service worker and applying COOP/COEP headers…',
  'phase.summaryUnsupported':
    'Requires HTTPS or localhost so SharedArrayBuffer and synchronous stdin can run.',
  'phase.readinessCount': '{ready} of {total} checks active',

  'coi.label': 'Cross-Origin Isolation',
  'coi.state.isolated': 'Isolated',
  'coi.state.reloading': 'Reloading',
  'coi.state.pending': 'Pending',
  'coi.state.unsupported': 'Unavailable',
  'coi.detail.isolated': 'COOP & COEP active',
  'coi.detail.reloading': 'Applying isolation headers…',
  'coi.detail.pending': 'Awaiting worker control',
  'coi.detail.unsupported': 'Insecure or blocked context',
  'coi.errorDetail': 'Isolation error: {message}',

  'sab.label': 'SharedArrayBuffer',
  'sab.ready': 'Ready',
  'sab.unavailable': 'Unavailable',
  'sab.detail.ready': 'Synchronous stdin & interrupts enabled',
  'sab.detail.unavailable': 'Requires cross-origin isolation',

  'sw.label': 'Service Worker',
  'sw.active': 'Active',
  'sw.registering': 'Registering',
  'sw.detail.active': 'Offline cache & header proxy active',
  'sw.detail.registering': 'Installing offline app shell…',

  'offline.label': 'Connection',
  'offline.badgeReady': 'Offline Ready',
  'offline.online': 'Online',
  'offline.offline': 'Offline',
  'offline.detail.online': 'App shell cached for Airplane Mode',
  'offline.detail.offline': 'Running cleanly from local cache',

  'arch.sectionTitle': 'On-Device Architecture',
  'arch.storage.title': 'Private Device Files',
  'arch.storage.desc':
    'OPFS workspace and IndexedDB metadata with zero telemetry.',
  'arch.engines.title': 'Self-Hosted Runtimes',
  'arch.engines.desc':
    'HTML/JS, TypeScript, Python, and C/C++ bundled for same-origin workers.',
  'arch.visualizer.title': 'Memory Visualizer',
  'arch.visualizer.desc':
    'Step-by-step stack frames, heap objects, and reference graphs.',

  'language.label': 'Language',
  'language.en': 'English',
  'language.ru': 'Русский',
  'language.uk': 'Українська',
  'language.short.en': 'EN',
  'language.short.ru': 'RU',
  'language.short.uk': 'UK',

  'theme.label': 'Theme',
  'theme.system': 'System',
  'theme.dark': 'Dark',
  'theme.light': 'Light',
};
