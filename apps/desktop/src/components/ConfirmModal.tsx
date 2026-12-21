import type { ReactNode } from 'react';
import { Button } from './Button';
import { Modal } from './Modal';

// Confirm dialog: title, body, Cancel + confirm action.
export function ConfirmModal({ label, title, body, confirmLabel, confirmClass = 'btn-delete-confirm',
  confirmDisabled, onCancel, onConfirm }: {
  label: string;
  title: ReactNode;
  body: ReactNode;
  confirmLabel: ReactNode;
  confirmClass?: string;
  confirmDisabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal label={label} alert onClose={onCancel}>
      <h2 className="modal-confirm-title">{title}</h2>
      <p className="muted small">{body}</p>
      <div className="modal-actions">
        <span />
        <span className="modal-actions-right">
          <Button type="button" className="connect" onClick={onCancel}>Cancel</Button>
          <Button type="button" className={confirmClass}
            disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </span>
      </div>
    </Modal>
  );
}
