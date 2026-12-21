import { randomUUID } from 'crypto';
import { isDateKey } from './tasks';

/**
 * Canonical note / countdown models shared by every surface:
 *   Note:      { id, title, body, date: 'YYYY-MM-DD' | null, pinned,
 *                createdAt: epoch-ms, updatedAt: epoch-ms }
 *   Countdown: { id, title, targetDate: 'YYYY-MM-DD',
 *                createdAt: epoch-ms, updatedAt: epoch-ms }
 *
 * Normalization (read and write, like tasks.ts): unknown fields are
 * dropped, titles are trimmed, over-long title/body are truncated,
 * ISO-string timestamps become epoch ms (epoch seconds are scaled
 * up), and duplicates by id collapse with the last write winning
 * (first position kept).
 *
 * A note needs a non-empty title OR body. Its `date` is optional:
 * a missing/invalid date normalizes to null (never a 400) so a
 * client with a stale/garbled date cannot lose the note itself.
 * A countdown needs a non-empty title AND a valid `targetDate`;
 * either missing makes the entry invalid (PUT rejects with 400
 * naming the index; stored-data reads drop it).
 */

export const NOTE_TITLE_MAX = 200;
export const NOTE_BODY_MAX = 10_000;
export const COUNTDOWN_TITLE_MAX = 200;

export interface Note {
  id: string;
  title: string;
  body: string;
  /** Local day key, YYYY-MM-DD, or null for an undated note. */
  date: string | null;
  pinned: boolean;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
}

export interface Countdown {
  id: string;
  title: string;
  /** Local day key, YYYY-MM-DD. */
  targetDate: string;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
}

function normalizeId(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 128);
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return randomUUID();
}

/** Epoch-ms timestamp; null when `raw` carries no usable time. */
function parseEpochMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    // Epoch seconds (pre-2001 in ms) -> ms.
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/**
 * createdAt falls back to `now`; updatedAt falls back to createdAt
 * (an entry never claims to be edited before it existed by default).
 */
function normalizeTimestamps(
  raw: Record<string, unknown>,
  now: number,
): { createdAt: number; updatedAt: number } {
  const createdAt = parseEpochMs(raw.createdAt ?? raw.created_at) ?? now;
  const updatedAt = parseEpochMs(raw.updatedAt ?? raw.updated_at) ?? createdAt;
  return { createdAt, updatedAt };
}

function normalizeTitle(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : '';
}

/**
 * Normalize one raw note. Returns null when neither title nor body
 * has non-whitespace content (callers decide: PUT rejects,
 * stored-data reads drop). Body text is otherwise preserved as-is
 * (only truncated to NOTE_BODY_MAX).
 */
export function normalizeNote(raw: unknown, now: number = Date.now()): Note | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const n = raw as Record<string, unknown>;
  const title = normalizeTitle(n.title, NOTE_TITLE_MAX);
  const body = typeof n.body === 'string' ? n.body.slice(0, NOTE_BODY_MAX) : '';
  if (!title && !body.trim()) return null;
  return {
    id: normalizeId(n.id),
    title,
    body,
    // Invalid/missing date -> null, documented in the module header.
    date: isDateKey(n.date) ? n.date : null,
    pinned: n.pinned === true,
    ...normalizeTimestamps(n, now),
  };
}

/**
 * Normalize one raw countdown. Returns null when the title is empty
 * or `targetDate` is not a valid YYYY-MM-DD day key.
 */
export function normalizeCountdown(
  raw: unknown,
  now: number = Date.now(),
): Countdown | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const title = normalizeTitle(c.title, COUNTDOWN_TITLE_MAX);
  if (!title || !isDateKey(c.targetDate)) return null;
  return {
    id: normalizeId(c.id),
    title,
    targetDate: c.targetDate,
    ...normalizeTimestamps(c, now),
  };
}

export interface NormalizeResult<T> {
  items: T[];
  /** First invalid entry index, or -1. */
  invalidIndex: number;
  /** Field that made that entry invalid, or null. */
  invalidField: string | null;
}

function normalizeList<T extends { id: string }>(
  raw: unknown[],
  normalizeOne: (entry: unknown) => T | null,
  invalidFieldOf: (entry: unknown) => string,
): NormalizeResult<T> {
  const byId = new Map<string, T>();
  const order: string[] = [];
  let invalidIndex = -1;
  let invalidField: string | null = null;
  raw.forEach((entry, i) => {
    const item = normalizeOne(entry);
    if (!item) {
      if (invalidIndex === -1) {
        invalidIndex = i;
        invalidField = invalidFieldOf(entry);
      }
      return;
    }
    // Dedupe by id: last write wins, first position kept.
    if (!byId.has(item.id)) order.push(item.id);
    byId.set(item.id, item);
  });
  return {
    items: order.map((id) => byId.get(id) as T),
    invalidIndex,
    invalidField,
  };
}

/** Normalize a note list; see module header for the rules. Pure. */
export function normalizeNotes(
  raw: unknown[],
  now: number = Date.now(),
): { notes: Note[]; invalidIndex: number; invalidField: string | null } {
  const { items, invalidIndex, invalidField } = normalizeList(
    raw,
    (entry) => normalizeNote(entry, now),
    () => 'title',
  );
  return { notes: items, invalidIndex, invalidField };
}

/** Normalize a countdown list; see module header for the rules. Pure. */
export function normalizeCountdowns(
  raw: unknown[],
  now: number = Date.now(),
): { countdowns: Countdown[]; invalidIndex: number; invalidField: string | null } {
  const { items, invalidIndex, invalidField } = normalizeList(
    raw,
    (entry) => normalizeCountdown(entry, now),
    (entry) => {
      const c =
        entry && typeof entry === 'object' && !Array.isArray(entry)
          ? (entry as Record<string, unknown>)
          : {};
      return normalizeTitle(c.title, COUNTDOWN_TITLE_MAX) ? 'targetDate' : 'title';
    },
  );
  return { countdowns: items, invalidIndex, invalidField };
}
