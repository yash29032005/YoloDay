import { addDaysKey, parseDateKey } from '../api';

/** Monday of the week containing `key`. */
export function mondayOf(key: string): string {
  const d = parseDateKey(key);
  const offset = (d.getDay() + 6) % 7;
  return addDaysKey(key, -offset);
}
export function monthLabel(key: string): string {
  return parseDateKey(key).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}
export function dayLabel(key: string): string {
  return parseDateKey(key).toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long',
  });
}

export function shortDate(key: string): string {
  return parseDateKey(key).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}
