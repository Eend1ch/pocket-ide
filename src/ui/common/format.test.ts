import { describe, expect, it } from 'vitest';
import { translate } from '../../core/i18n';
import {
  formatBytes,
  formatRelativeTime,
  getLangBadgeLabel,
  getLangTone,
} from './format';

describe('ui/common/format', () => {
  const enT = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
    translate('en', key, params);
  const ruT = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
    translate('ru', key, params);

  it('formats language badge labels and tones across ProjectLang variants', () => {
    expect(getLangBadgeLabel('web', enT)).toBe('HTML/JS');
    expect(getLangBadgeLabel('typescript', enT)).toBe('TS');
    expect(getLangBadgeLabel('python', enT)).toBe('Python');
    expect(getLangBadgeLabel('cpp', enT)).toBe('C++');
    expect(getLangBadgeLabel('empty', enT)).toBe('Empty');
    expect(getLangBadgeLabel('empty', ruT)).toBe('Пустой');

    expect(getLangTone('web')).toBe('blue');
    expect(getLangTone('typescript')).toBe('blue');
    expect(getLangTone('python')).toBe('emerald');
    expect(getLangTone('cpp')).toBe('amber');
    expect(getLangTone('empty')).toBe('neutral');
  });

  it('formats relative timestamps across seconds, minutes, hours, days, and dates', () => {
    const now = new Date('2026-06-15T12:00:00Z').getTime();

    expect(formatRelativeTime(now - 20_000, enT, 'en', now)).toBe('just now');
    expect(formatRelativeTime(now - 5 * 60_000, enT, 'en', now)).toBe('5m ago');
    expect(formatRelativeTime(now - 3 * 3_600_000, enT, 'en', now)).toBe('3h ago');
    expect(formatRelativeTime(now - 2 * 86_400_000, enT, 'en', now)).toBe('2d ago');

    const older = new Date('2026-05-01T12:00:00Z').getTime();
    const formatted = formatRelativeTime(older, enT, 'en', now);
    expect(formatted.length).toBeGreaterThan(0);
    expect(formatted).not.toContain('ago');
  });

  it('formats byte sizes cleanly across locales and GB rollover', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(0, 'en')).toBe('0 B');
    expect(formatBytes(512, 'en')).toBe('512 B');
    expect(formatBytes(1536, 'en')).toBe('1.5 KB');
    expect(formatBytes(2 * 1024 * 1024, 'en')).toBe('2.0 MB');
    expect(formatBytes(1.5 * 1024 * 1024 * 1024, 'en')).toBe('1.5 GB');

    expect(formatBytes(0, 'ru')).toBe('0 Б');
    expect(formatBytes(512, 'ru')).toBe('512 Б');
    expect(formatBytes(1536, 'ru')).toBe('1.5 КБ');
    expect(formatBytes(2 * 1024 * 1024, 'ru')).toBe('2.0 МБ');
    expect(formatBytes(2 * 1024 * 1024 * 1024, 'ru')).toBe('2.0 ГБ');

    expect(formatBytes(0, 'uk')).toBe('0 Б');
    expect(formatBytes(1536, 'uk')).toBe('1.5 КБ');
    expect(formatBytes(2 * 1024 * 1024, 'uk')).toBe('2.0 МБ');
    expect(formatBytes(2 * 1024 * 1024 * 1024, 'uk')).toBe('2.0 ГБ');
  });
});
