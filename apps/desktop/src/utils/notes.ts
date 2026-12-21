import type { Note } from '../api';

/** 1-2 letter tile initials for a note in the expanded sidebar. */
export function noteInitials(note: Note): string {
  const text = (note.title || note.body || 'Untitled').trim();
  return text.split(/\s+/).slice(0, 2)
    .map((w) => w[0]?.toUpperCase()).join('') || 'N';
}
