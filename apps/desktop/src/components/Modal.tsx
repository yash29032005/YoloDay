import type { ReactNode } from 'react';

// Backdrop + dialog shell shared by every modal.
export function Modal({ label, alert, onClose, children }: {
  label: string;
  alert?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role={alert ? 'alertdialog' : 'dialog'} aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}
