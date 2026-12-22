import { SOURCE_TAG_COLORS } from '../theme';
import type { Note, TagDef } from '../types';
import { isDateKey } from './date';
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

export function notesSignature(notes: Note[]): string {
  return JSON.stringify(
    notes
      .map((n) => [n.id, n.title, n.body, n.date, n.pinned, n.createdAt, n.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

/**
 * Tag colours for the native payload: name -> colour key. Source-tag
 * defaults (github/gitlab/needs-you/…) sit under the registry colours,
 * so lock chips match the app even before registration syncs.
 */
export function lockTagColors(tagDefs: TagDef[]): Record<string, string> {
  return {
    ...SOURCE_TAG_COLORS,
    ...Object.fromEntries(tagDefs.map((def) => [def.name, def.color])),
  };
}

/** Pinned note for lock surfaces: one truncated line, or undefined. */
export function lockPinnedNote(notes: Note[]): string | undefined {
  const pinned = sortNotes(notes).find((note) => note.pinned);
  if (!pinned) return undefined;
  const text = (pinned.title.trim() || pinned.body.trim()).replace(/\s+/g, ' ');
  if (!text) return undefined;
  return text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;
}
