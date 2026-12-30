'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

const never = () => () => undefined;

/** This Cairn's own address; empty until the page runs in a browser. */
export const useOrigin = (): string =>
  useSyncExternalStore(
    never,
    () => window.location.origin,
    () => '',
  );

/** A text to take away whole: shown in full, copied by its button. */
export function CopyField({
  label,
  text,
  rows,
}: {
  label: string;
  text: string;
  rows: number;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle');
  const field = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      timer.current = setTimeout(() => setState('idle'), 1500);
    } catch {
      // No clipboard (an insecure origin): select it for Cmd/Ctrl+C instead.
      field.current?.select();
      setState('refused');
    }
  };

  return (
    <div className="token-field copy-field">
      <div className="token-fieldhead">
        <span>{label}</span>
        <button
          type="button"
          className="studio-button"
          aria-label={state === 'copied' ? `${label}: copied` : `Copy: ${label}`}
          onClick={() => void copy()}
        >
          {state === 'copied' ? (
            <Check size={14} aria-hidden="true" />
          ) : (
            <Copy size={14} aria-hidden="true" />
          )}
          {state === 'copied' ? 'Copied' : 'Copy'}
        </button>
      </div>
      <textarea
        ref={field}
        className="studio-input mono"
        readOnly
        rows={rows}
        value={text}
        aria-label={label}
        onFocus={(event) => event.currentTarget.select()}
      />
      {state === 'refused' && (
        <p className="studio-error" role="alert">
          Copying is not allowed here. Select the text and copy it.
        </p>
      )}
    </div>
  );
}
