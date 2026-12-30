'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { type CodeLanguage, highlightCode } from './code-highlight';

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
  language,
}: {
  label: string;
  text: string;
  language?: CodeLanguage;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle');
  const field = useRef<HTMLPreElement>(null);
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
      if (field.current)
        window.getSelection()?.selectAllChildren(field.current);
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
      <pre ref={field} className="studio-input mono">
        {highlightCode(text, language).map((token, at) => (
          <span
            key={at}
            className={token.kind === 'plain' ? undefined : `sql-${token.kind}`}
          >
            {token.text}
          </span>
        ))}
      </pre>
      {state === 'refused' && (
        <p className="studio-error" role="alert">
          Copying is not allowed here. The text is selected: copy it with the keyboard.
        </p>
      )}
    </div>
  );
}
