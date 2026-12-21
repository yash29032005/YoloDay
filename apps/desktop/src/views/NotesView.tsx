import type { Dispatch, SetStateAction } from 'react';
import { sortNotes, type Note } from '../api';
import { PinIcon } from '../components/icons';
import { shortDate } from '../utils/date';

export function NotesView({ notes, setNoteEditor, togglePin }: {
  notes: Note[];
  setNoteEditor: Dispatch<SetStateAction<{ note: Note | null } | null>>;
  togglePin: (note: Note) => void;
}) {
  return (
    <>
      <header className="head"><h1>Notes</h1></header>

      <section className="card notes-card">
        <div className="notes-head">
          <h2>Notes</h2>
          <button type="button" className="connect" title="Pin a note for your lock screen"
            onClick={() => setNoteEditor({ note: null })}>
            Add
          </button>
        </div>
        {notes.length === 0 ? (
          <p className="muted small">No notes.</p>
        ) : (
          sortNotes(notes).map((note) => (
            <div key={note.id} className="note-row">
              <button type="button"
                className={note.pinned ? 'pin-btn pin-on' : 'pin-btn'}
                aria-label={note.pinned ? `Unpin ${note.title || 'note'}` : `Pin ${note.title || 'note'}`}
                title={note.pinned ? 'Unpin' : 'Pin'}
                onClick={() => togglePin(note)}>
                <PinIcon filled={note.pinned} />
              </button>
              <button type="button" className="note-main"
                onClick={() => setNoteEditor({ note })}>
                <span className="note-title-row">
                  <span className="note-title">{note.title || 'Untitled'}</span>
                  {note.date && <span className="muted small">{shortDate(note.date)}</span>}
                </span>
                {note.body && <span className="note-body muted">{note.body}</span>}
              </button>
            </div>
          ))
        )}
      </section>
    </>
  );
}
