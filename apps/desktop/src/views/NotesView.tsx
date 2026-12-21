import type { Dispatch, SetStateAction } from 'react';
import {
  countdownLabel, sortCountdowns, sortNotes,
  type Countdown, type Note,
} from '../api';
import { PinIcon } from '../components/icons';
import { shortDate } from '../utils/date';
import { noteInitials, notePreviewLines, noteTint } from '../utils/notes';

export function NotesView({ notes, countdowns, setNoteEditor, setCountdownEditor,
  togglePin }: {
  notes: Note[];
  countdowns: Countdown[];
  setNoteEditor: Dispatch<SetStateAction<{ note: Note | null } | null>>;
  setCountdownEditor: Dispatch<SetStateAction<{ countdown: Countdown | null } | null>>;
  togglePin: (note: Note) => void;
}) {
  return (
    <>
  <header className="head"><h1>Notes</h1></header>

  <section className="card notes-card">
    <div className="notes-head">
      <h2>Countdowns</h2>
      <button type="button" className="connect"
        onClick={() => setCountdownEditor({ countdown: null })}>
        Add
      </button>
    </div>
    {countdowns.length === 0 ? (
      <p className="muted small">No countdowns.</p>
    ) : (
      <div className="countdown-grid">
        {sortCountdowns(countdowns).map((countdown) => (
          <button key={countdown.id} type="button" className="countdown-card"
            onClick={() => setCountdownEditor({ countdown })}>
            <span className="countdown-title">{countdown.title}</span>
            <span className="countdown-card-foot">
              <span className="muted small">{shortDate(countdown.targetDate)}</span>
              <span className="countdown-pill">{countdownLabel(countdown.targetDate)}</span>
            </span>
          </button>
        ))}
      </div>
    )}
  </section>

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
      <div className="notes-grid">
        {sortNotes(notes).map((note) => {
          const tint = noteTint(note);
          return (
            <article key={note.id} className="note-card"
              style={{ background: `linear-gradient(160deg, ${tint}1f, ${tint}0a 55%, transparent), var(--surface)`, borderColor: `${tint}33` }}>
              <div className="note-card-head">
                <span className="note-tile" aria-hidden="true"
                  style={{ background: `${tint}26`, color: tint, borderColor: `${tint}40` }}>
                  {noteInitials(note)}
                </span>
                <button type="button"
                  className={note.pinned ? 'pin-btn pin-on' : 'pin-btn'}
                  aria-label={note.pinned ? `Unpin ${note.title || 'note'}` : `Pin ${note.title || 'note'}`}
                  title={note.pinned ? 'Unpin' : 'Pin'}
                  onClick={() => togglePin(note)}>
                  <PinIcon filled={note.pinned} />
                </button>
              </div>
              <button type="button" className="note-card-main"
                onClick={() => setNoteEditor({ note })}>
                <span className="note-title">{note.title || 'Untitled'}</span>
                {note.body && (
                  <span className="note-body muted"
                    style={{ WebkitLineClamp: notePreviewLines(note) }}>
                    {note.body}
                  </span>
                )}
                {note.date && <span className="note-card-date">{shortDate(note.date)}</span>}
              </button>
            </article>
          );
        })}
      </div>
    )}
  </section>
    </>
  );
}
