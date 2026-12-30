'use client';

import { X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';

import { curlCommand, TOKEN_PLACEHOLDER } from '@/lib/commands';

import { CopyField } from './copy-field';

/**
 * How a script reads what is on screen: the address of the stored rows and a
 * command to try it with. A private one needs a token, which goes where the
 * placeholder is.
 */
export function CodeDialog({
  title,
  address,
  isPrivate,
  limit,
  onClose,
}: {
  title: string;
  address: string;
  isPrivate: boolean;
  /** The most rows the address asks for, when it says so. */
  limit?: number;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="modal token-dialog"
      aria-label={`Use ${title} in code`}
      onClose={onClose}
    >
      <div className="modal-head">
        <h2>Use in code</h2>
        <button
          type="button"
          aria-label="Close"
          onClick={() => dialog.current?.close()}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="modal-body token-dialog-body">
        <p className="token-hint">
          The stored rows of <strong>{title}</strong> as JSON, with the filters
          as they are now{limit ? `, up to ${limit.toLocaleString('en')} of them` : ''}.
          Reading them never runs the query.
        </p>
        <CopyField
          label="Command"
          text={curlCommand(address, isPrivate ? TOKEN_PLACEHOLDER : undefined)}
          rows={3}
        />
        <CopyField label="Address" text={address} rows={2} />
        <p className="token-hint">
          {isPrivate ? (
            <>
              It is private: put one of your{' '}
              <Link href="/settings/tokens">API tokens</Link> in place of{' '}
              <code>{TOKEN_PLACEHOLDER}</code>.
            </>
          ) : (
            'It opens for anyone, so no token is needed.'
          )}
        </p>
      </div>
    </dialog>
  );
}
