import { TAG_COLORS, TAG_COLOR_KEYS, type Note } from '../api';

/** 1-2 letter tile initials for a note in the expanded sidebar. */
export function noteInitials(note: Note): string {
  const text = (note.title || note.body || 'Untitled').trim();
  return text.split(/\s+/).slice(0, 2)
    .map((w) => w[0]?.toUpperCase()).join('') || 'N';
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
  return len > 220 ? 7 : len > 120 ? 5 : len > 45 ? 3 : 2;
}
