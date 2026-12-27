import type { Locale, Translator } from '../../core/i18n';
import type { ProjectLang } from '../../core/projects/types';

export type LangTone = 'blue' | 'emerald' | 'amber' | 'neutral';

export function getLangBadgeLabel(lang: ProjectLang, translate: Translator): string {
  switch (lang) {
    case 'web':
      return translate('home.lang.web');
    case 'typescript':
      return translate('home.lang.typescript');
    case 'python':
      return translate('home.lang.python');
    case 'cpp':
      return translate('home.lang.cpp');
    case 'empty':
    default:
      return translate('home.lang.empty');
  }
}

export function getLangTone(lang: ProjectLang): LangTone {
  switch (lang) {
    case 'web':
    case 'typescript':
      return 'blue';
    case 'python':
      return 'emerald';
    case 'cpp':
      return 'amber';
    case 'empty':
    default:
      return 'neutral';
  }
}

export function formatRelativeTime(
  timestamp: number,
  translate: Translator,
  locale: Locale,
  now: number = Date.now(),
): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return translate('time.justNow');
  }

  const diffMs = Math.max(0, now - timestamp);
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 1) {
    return translate('time.justNow');
  }
  if (diffMinutes < 60) {
    return translate('time.minutesAgo', { count: diffMinutes });
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return translate('time.hoursAgo', { count: diffHours });
  }

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return translate('time.daysAgo', { count: diffDays });
  }

  const date = new Date(timestamp);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      year: sameYear ? undefined : 'numeric',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatBytes(bytes: number, locale: Locale = 'en'): string {
  const units =
    locale === 'ru' || locale === 'uk'
      ? ['Б', 'КБ', 'МБ', 'ГБ']
      : ['B', 'KB', 'MB', 'GB'];

  if (!Number.isFinite(bytes) || bytes <= 0) {
    return `0 ${units[0]}`;
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} ${units[0]}`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} ${units[1]}`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} ${units[2]}`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} ${units[3]}`;
}
