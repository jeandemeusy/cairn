'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * A short form in a dialog: what a "New …" button opens. What goes wrong is
 * said in it, since the page behind is out of reach while it is open.
 */
export function FormDialog({
  title,
  action,
  busy,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  /** What the submit button says. */
  action: string;
  busy: boolean;
  error: string | null;
  onSubmit: () => void;
  onClose: () => void;
  /** The fields; the first one starts with the focus. */
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();

  useEffect(() => {
    const node = dialog.current;
    if (!node || node.open) return;
    node.showModal();
    // It would start on the close button, the first thing in it.
    node.querySelector<HTMLElement>('form :is(input, select, textarea)')?.focus();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="modal form-dialog"
      aria-labelledby={heading}
      onClose={onClose}
    >
      <div className="modal-head">
        <h2 id={heading}>{title}</h2>
        <button
          type="button"
          aria-label="Close"
          onClick={() => dialog.current?.close()}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <form
        className="modal-body"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {children}
        {error && (
          <p className="studio-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-dialog-actions">
          <button
            type="button"
            className="studio-button"
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="studio-button primary"
            disabled={busy}
          >
            {action}
          </button>
        </div>
      </form>
    </dialog>
  );
}
