import type { Lang } from '../i18n';
import { localDateKey } from '../native';

/** Local 'YYYY-MM-DD' (never UTC: the day is the user's day). */
export function dateKey(d: Date = new Date()): string {
  return localDateKey(d);
}

export function parseDateKey(key: string): Date {
  const [y, m, day] = key.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, day ?? 1);
}

export function isDateKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    dateKey(parseDateKey(value)) === value
  );
}

export function addDaysKey(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return dateKey(d);
}

/** Monday-start week containing `key`. */
export function startOfWeekKey(key: string): string {
  const d = parseDateKey(key);
  const sinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - sinceMonday);
  return dateKey(d);
}

export function localeFor(lang: Lang): string {
  return lang === 'hi' ? 'hi-IN' : 'en-IN';
}

export function formatDayLabel(lang: Lang, key: string): string {
  return parseDateKey(key).toLocaleDateString(localeFor(lang), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export function formatShortDay(lang: Lang, key: string): string {
  return parseDateKey(key).toLocaleDateString(localeFor(lang), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function formatDateLabel(lang: Lang): string {
  return formatDayLabel(lang, dateKey());
}
