import type { Strings } from '../i18n';
import { TAG_COLORS, TAG_COLOR_KEYS } from '../theme';
import type { Countdown, Note, TagDef } from '../types';
import { isDateKey, parseDateKey } from './date';
import { parseStamp } from './tasks';

export function normalizeNote(raw: unknown): Note | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string') return null;
  const title = typeof obj.title === 'string' ? obj.title : '';
  const body = typeof obj.body === 'string' ? obj.body : '';
  if (!title.trim() && !body.trim()) return null;
  const updatedAt = parseStamp(obj.updatedAt);
  const createdAt = parseStamp(obj.createdAt) || updatedAt;
  return {
    id: obj.id,
    title,
    body,
    date: isDateKey(obj.date) ? obj.date : null,
    pinned: Boolean(obj.pinned),
    createdAt,
    updatedAt,
  };
}

export function normalizeCountdown(raw: unknown): Countdown | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.title !== 'string' || !obj.title.trim()) {
    return null;
  }
  if (!isDateKey(obj.targetDate)) return null;
  const updatedAt = parseStamp(obj.updatedAt);
  return {
    id: obj.id,
    title: obj.title,
    targetDate: obj.targetDate,
    createdAt: parseStamp(obj.createdAt) || updatedAt,
    updatedAt,
  };
}

/** Pinned first, then most recently edited first. */
export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      b.updatedAt - a.updatedAt ||
      b.createdAt - a.createdAt ||
      a.title.localeCompare(b.title),
  );
}

/** Initials tile text for a note: first letters of its first two words. */
export function noteInitials(note: Note): string {
  const words = (note.title.trim() || note.body.trim()).split(/\s+/).filter(Boolean);
  const initials = words
    .slice(0, 2)
    .map((word) => [...word][0]?.toUpperCase() ?? '')
    .join('');
  return initials || 'N';
}

/** Deterministic subtle tint for a note card, from the tag palette. */
export function noteTint(note: Note): string {
  let hash = 0;
  for (const ch of note.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TAG_COLORS[TAG_COLOR_KEYS[hash % TAG_COLOR_KEYS.length]];
}

/** Preview lines by content length, so cards vary in height. */
export function notePreviewLines(note: Note): number {
  const len = note.body.trim().length;
  return len > 180 ? 7 : len > 100 ? 5 : len > 40 ? 3 : 2;
}

/** Split notes into two masonry columns, balancing estimated heights. */
export function noteColumns(notes: Note[]): [Note[], Note[]] {
  const cols: [Note[], Note[]] = [[], []];
  const heights = [0, 0];
  for (const note of notes) {
    const i = heights[0] <= heights[1] ? 0 : 1;
    cols[i].push(note);
    heights[i] += 90 + notePreviewLines(note) * 18;
  }
  return cols;
}

/** Whole days from `fromKey` to `toKey` (negative = `toKey` is past). */
export function daysBetween(fromKey: string, toKey: string): number {
  const ms = parseDateKey(toKey).getTime() - parseDateKey(fromKey).getTime();
  // Local midnights: a DST shift makes a day 23/25h, hence the round.
  return Math.round(ms / 86_400_000);
}

/** Nearest first: today/upcoming ascending, then past, most recent first. */
export function sortCountdowns(countdowns: Countdown[], today: string): Countdown[] {
  return [...countdowns].sort((a, b) => {
    const da = daysBetween(today, a.targetDate);
    const db = daysBetween(today, b.targetDate);
    if (da >= 0 && db >= 0) return da - db || a.createdAt - b.createdAt;
    if (da < 0 && db < 0) return db - da || a.createdAt - b.createdAt;
    return da >= 0 ? -1 : 1;
  });
}

export function notesSignature(notes: Note[]): string {
  return JSON.stringify(
    notes
      .map((n) => [n.id, n.title, n.body, n.date, n.pinned, n.createdAt, n.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

export function countdownsSignature(countdowns: Countdown[]): string {
  return JSON.stringify(
    countdowns
      .map((cd) => [cd.id, cd.title, cd.targetDate, cd.createdAt, cd.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

/** "Today" / "Tomorrow" / "12 days left" / "3 days ago", localized. */
export function countdownWhen(t: Strings, diff: number): string {
  if (diff === 0) return t.today;
  if (diff === 1) return t.dayLeft;
  if (diff > 1) return t.daysLeft.replace('{count}', String(diff));
  if (diff === -1) return t.dayAgo;
  return t.daysAgo.replace('{count}', String(-diff));
}

/**
 * Lock-surface extras: nearest upcoming/today countdown as
 * "Exam · 12 days left", and the top pinned note (title, else body)
 * collapsed to one truncated line. Undefined when there is nothing to
 * show, so the native payload/layout stays exactly as before.
 */
export function lockCountdownLabel(
  countdowns: Countdown[],
  t: Strings,
  today: string,
): string | undefined {
  const next = sortCountdowns(countdowns, today).find(
    (cd) => daysBetween(today, cd.targetDate) >= 0,
  );
  if (!next) return undefined;
  return t.countdownLabel
    .replace('{title}', next.title.trim())
    .replace('{when}', countdownWhen(t, daysBetween(today, next.targetDate)));
}

/** Tag registry colours for the native payload: name -> colour key. */
export function lockTagColors(tagDefs: TagDef[]): Record<string, string> {
  return Object.fromEntries(tagDefs.map((def) => [def.name, def.color]));
}

export function lockPinnedNote(notes: Note[]): string | undefined {
  const pinned = sortNotes(notes).find((note) => note.pinned);
  if (!pinned) return undefined;
  const text = (pinned.title.trim() || pinned.body.trim()).replace(/\s+/g, ' ');
  if (!text) return undefined;
  return text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;
}
