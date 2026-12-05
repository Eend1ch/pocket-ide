import type { TranslationDict } from '../types';

export const ru: TranslationDict = {
  'app.name': 'PocketIDE',
  'app.tagline': 'Офлайн-IDE для iPhone на устройстве',
  'app.headline': 'Код и визуализация памяти офлайн на iPhone',
  'app.description':
    'Работает локально в WebAssembly и Web Workers с приватным хранилищем на устройстве и без облачного сервера.',

  'phase.badge': 'Фаза 0 · Каркас',
  'phase.statusLabel': 'Готовность среды',
  'phase.ready': 'Среда готова',
  'phase.initializing': 'Инициализация среды…',
  'phase.attention': 'Ограниченный режим',
  'phase.summaryReady':
    'Междоменная изоляция, общая память и офлайн-кэш активны.',
  'phase.summaryPending':
    'Регистрация service worker и применение заголовков COOP/COEP…',
  'phase.summaryUnsupported':
    'Требуется HTTPS или localhost для работы SharedArrayBuffer и синхронного stdin.',
  'phase.readinessCount': 'Активно проверок: {ready} из {total}',

  'coi.label': 'Междоменная изоляция',
  'coi.state.isolated': 'Изолировано',
  'coi.state.reloading': 'Перезагрузка',
  'coi.state.pending': 'Ожидание',
  'coi.state.unsupported': 'Недоступно',
  'coi.detail.isolated': 'COOP и COEP активны',
  'coi.detail.reloading': 'Применение заголовков…',
  'coi.detail.pending': 'Ожидание активации воркера',
  'coi.detail.unsupported': 'Контекст не изолирован',
  'coi.errorDetail': 'Ошибка изоляции: {message}',

  'sab.label': 'SharedArrayBuffer',
  'sab.ready': 'Готов',
  'sab.unavailable': 'Недоступен',
  'sab.detail.ready': 'Синхронный stdin и прерывания включены',
  'sab.detail.unavailable': 'Требуется междоменная изоляция',

  'sw.label': 'Service Worker',
  'sw.active': 'Активен',
  'sw.registering': 'Регистрация',
  'sw.detail.active': 'Офлайн-кэш и прокси заголовков активны',
  'sw.detail.registering': 'Установка офлайн-оболочки…',

  'offline.label': 'Подключение',
  'offline.badgeReady': 'Готов к офлайну',
  'offline.online': 'В сети',
  'offline.offline': 'Офлайн',
  'offline.detail.online': 'Оболочка кэширована для авиарежима',
  'offline.detail.offline': 'Работает автономно из локального кэша',

  'arch.sectionTitle': 'Локальная архитектура',
  'arch.storage.title': 'Файлы на устройстве',
  'arch.storage.desc':
    'Рабочая область в OPFS и метаданные в IndexedDB без телеметрии.',
  'arch.engines.title': 'Локальные движки',
  'arch.engines.desc':
    'HTML/JS, TypeScript, Python и C/C++ в одном источнике и воркерах.',
  'arch.visualizer.title': 'Визуализатор памяти',
  'arch.visualizer.desc':
    'Пошаговый стек, объекты кучи и граф ссылок с перемоткой.',

  'language.label': 'Язык',
  'language.en': 'English',
  'language.ru': 'Русский',
  'language.uk': 'Українська',
  'language.short.en': 'EN',
  'language.short.ru': 'RU',
  'language.short.uk': 'UK',

  'theme.label': 'Тема',
  'theme.system': 'Системная',
  'theme.dark': 'Тёмная',
  'theme.light': 'Светлая',
};
