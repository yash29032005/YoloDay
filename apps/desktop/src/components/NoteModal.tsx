import { useEffect, useState } from 'react';
import type { Note } from '../api';
import { Button } from './Button';
import { Modal } from './Modal';

export interface NoteDraft { title: string; body: string; date: string | null; pinned: boolean }

/** Note editor: same modal pattern as TaskDetailModal. */
export function NoteModal({ note, onClose, onSave, onDelete }: {
  note: Note | null;
  onClose: () => void;
  onSave: (draft: NoteDraft) => void;
  onDelete?: () => void;
}) {
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState(note?.body ?? '');
  const [date, setDate] = useState(note?.date ?? '');
  const [pinned, setPinned] = useState(note?.pinned ?? false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <Modal label={note ? 'Edit note' : 'New note'} onClose={onClose}>
      <input className="modal-title" value={title} autoFocus maxLength={200}
        onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
      <textarea className="modal-body" value={body} rows={5} maxLength={10000}
        onChange={(e) => setBody(e.target.value)} placeholder="Note" />
      <label className="modal-row">
        <span title="Optional">Date</span>
        <span className="modal-date">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {date && (
            <Button type="button" className="btn-danger" onClick={() => setDate('')}>Clear</Button>
          )}
        </span>
      </label>
      <label className="modal-row modal-check">
        <span>Pinned</span>
        <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
      </label>
      <div className="modal-actions">
        {onDelete
          ? <Button className="btn-danger" onClick={onDelete}>Delete</Button>
          : <span />}
        <span className="modal-actions-right">
          <Button className="connect" onClick={onClose}>Cancel</Button>
          <Button className="add-btn" disabled={!title.trim() && !body.trim()}
            onClick={() => onSave({
              title: title.trim(), body: body.trim(), date: date || null, pinned,
            })}>Save</Button>
        </span>
      </div>
    </Modal>
  );
}
