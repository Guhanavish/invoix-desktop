import React from 'react';
import Modal from './Modal';

export default function ConfirmDialog({
  open,
  title = 'Please confirm',
  // `description` / `confirmText` are accepted aliases: pages used both names.
  message,
  description,
  confirmLabel,
  confirmText,
  cancelLabel = 'Cancel',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}) {
  const body = message ?? description ?? '';
  const confirm = confirmLabel ?? confirmText ?? 'Confirm';

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onCancel}
      title={title}
      size="modal-sm"
      closeOnBackdrop={!busy}
      closeOnEscape={!busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Working…' : confirm}
          </button>
        </>
      }
    >
      <p className="confirm-text">{body}</p>
    </Modal>
  );
}
