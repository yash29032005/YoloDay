import { useEffect, useState } from 'react';
import { todayKey, type Countdown } from '../api';
import { Button } from './Button';
import { Modal } from './Modal';

export interface CountdownDraft { title: string; targetDate: string }

/** Countdown editor: same modal pattern as TaskDetailModal. */
export function CountdownModal({ countdown, onClose, onSave, onDelete }: {
  countdown: Countdown | null;
  onClose: () => void;
  onSave: (draft: CountdownDraft) => void;
  onDelete?: () => void;
}) {
  const [title, setTitle] = useState(countdown?.title ?? '');
  const [date, setDate] = useState(countdown?.targetDate ?? todayKey());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <Modal label={countdown ? 'Edit countdown' : 'New countdown'} onClose={onClose}>
      <input className="modal-title" value={title} autoFocus maxLength={200}
        onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
      <label className="modal-row">
        <span>Date</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className="modal-actions">
        {onDelete
          ? <Button className="btn-danger" onClick={onDelete}>Delete</Button>
          : <span />}
        <span className="modal-actions-right">
          <Button className="connect" onClick={onClose}>Cancel</Button>
          <Button className="add-btn" disabled={!title.trim() || !date}
            onClick={() => onSave({ title: title.trim(), targetDate: date })}>Save</Button>
        </span>
      </div>
    </Modal>
  );
}
