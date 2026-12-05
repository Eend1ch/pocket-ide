import type { TranslationDict } from '../types';

export const uk: TranslationDict = {
  'app.name': 'PocketIDE',
  'app.tagline': 'Офлайн-IDE для iPhone на пристрої',
  'app.headline': 'Код і візуалізація пам’яті офлайн на iPhone',
  'app.description':
    'Працює локально у WebAssembly та Web Workers із приватним сховищем на пристрої та без хмарного сервера.',

  'phase.badge': 'Фаза 0 · Каркас',
  'phase.statusLabel': 'Готовність середовища',
  'phase.ready': 'Середовище готове',
  'phase.initializing': 'Ініціалізація середовища…',
  'phase.attention': 'Обмежений режим',
  'phase.summaryReady':
    'Міждоменна ізоляція, спільна пам’ять та офлайн-кеш активні.',
  'phase.summaryPending':
    'Реєстрація service worker і застосування заголовків COOP/COEP…',
  'phase.summaryUnsupported':
    'Потрібен HTTPS або localhost для роботи SharedArrayBuffer і синхронного stdin.',
  'phase.readinessCount': 'Активно перевірок: {ready} із {total}',

  'coi.label': 'Міждоменна ізоляція',
  'coi.state.isolated': 'Ізольовано',
  'coi.state.reloading': 'Перезавантаження',
  'coi.state.pending': 'Очікування',
  'coi.state.unsupported': 'Недоступно',
  'coi.detail.isolated': 'COOP і COEP активні',
  'coi.detail.reloading': 'Застосування заголовків…',
  'coi.detail.pending': 'Очікування активації воркера',
  'coi.detail.unsupported': 'Контекст не ізольовано',
  'coi.errorDetail': 'Помилка ізоляції: {message}',

  'sab.label': 'SharedArrayBuffer',
  'sab.ready': 'Готовий',
  'sab.unavailable': 'Недоступний',
  'sab.detail.ready': 'Синхронний stdin і переривання увімкнено',
  'sab.detail.unavailable': 'Потрібна міждоменна ізоляція',

  'sw.label': 'Service Worker',
  'sw.active': 'Активний',
  'sw.registering': 'Реєстрація',
  'sw.detail.active': 'Офлайн-кеш і проксі заголовків активні',
  'sw.detail.registering': 'Встановлення офлайн-оболонки…',

  'offline.label': 'З’єднання',
  'offline.badgeReady': 'Готовий до офлайну',
  'offline.online': 'Онлайн',
  'offline.offline': 'Офлайн',
  'offline.detail.online': 'Оболонку кешовано для авіарежиму',
  'offline.detail.offline': 'Працює автономно з локального кешу',

  'arch.sectionTitle': 'Локальна архітектура',
  'arch.storage.title': 'Файли на пристрої',
  'arch.storage.desc':
    'Робоча область в OPFS і метадані в IndexedDB без телеметрії.',
  'arch.engines.title': 'Локальні рушії',
  'arch.engines.desc':
    'HTML/JS, TypeScript, Python і C/C++ в одному джерелі та воркерах.',
  'arch.visualizer.title': 'Візуалізатор пам’яті',
  'arch.visualizer.desc':
    'Покроковий стек, об’єкти купи й граф посилань із перемоткою.',

  'language.label': 'Мова',
  'language.en': 'English',
  'language.ru': 'Русский',
  'language.uk': 'Українська',
  'language.short.en': 'EN',
  'language.short.ru': 'RU',
  'language.short.uk': 'UK',

  'theme.label': 'Тема',
  'theme.system': 'Системна',
  'theme.dark': 'Темна',
  'theme.light': 'Світла',
};
