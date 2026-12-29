'use client';

import { Check, Copy, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, ApiError } from '../../api';
import { useSession } from '../../session';

type Token = {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string | null;
  expired: boolean;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

const EXPIRY = [
  { value: '', label: 'Never' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
];

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

/**
 * The new token, in a dialog so it cannot be missed. This is the only time the
 * secret is known: the server keeps just a hash of it.
 */
function NewToken({
  secret,
  onClose,
}: {
  secret: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const example = `curl -H "Authorization: Bearer ${secret}" \\\n  ${origin}/api/v1/dashboards`;

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setFailed(false);
      setCopied(what);
      setTimeout(() => setCopied((current) => (current === what ? null : current)), 1500);
    } catch {
      setFailed(true);
    }
  };

  const field = (what: string, name: string, text: string, rows: number) => (
    <div className="token-field">
      <div className="token-fieldhead">
        <span>{name}</span>
        <button type="button" className="studio-button" onClick={() => void copy(what, text)}>
          {copied === what ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied === what ? 'Copied' : 'Copy'}
        </button>
      </div>
      <textarea
        className="studio-input mono"
        readOnly
        rows={rows}
        value={text}
        aria-label={name}
        onFocus={(event) => event.currentTarget.select()}
      />
    </div>
  );

  return (
    <dialog
      ref={dialog}
      className="modal token-dialog"
      aria-label="Your new token"
      onClose={onClose}
    >
      <div className="modal-head">
        <div className="token-dialog-title">
          <h2>Your new token</h2>
          <span className="token-once">Shown once</span>
        </div>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="modal-body token-dialog-body">
        <p className="token-hint">
          It is not kept and cannot be shown again. Treat it like a password.
        </p>
        {field('token', 'Token', secret, 2)}
        {field('example', 'Try it', example, 3)}
        {failed && (
          <p className="studio-error" role="alert">
            Copying is not allowed here. Select the text and copy it.
          </p>
        )}
      </div>
    </dialog>
  );
}

/**
 * The account's own read-only API tokens: made here, shown once, ended here.
 * Each reads what this account reads and can change nothing.
 */
export function TokenSettings() {
  const { member } = useSession();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [expiry, setExpiry] = useState('');
  const [busy, setBusy] = useState(false);
  // The only time the secret is known: the server keeps just a hash of it.
  const [fresh, setFresh] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  // The token whose revoke is waiting for a second click: it cannot be undone.
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const listed = await api<{ tokens: Token[] }>('/api/v1/auth/tokens');
      setTokens(listed.tokens);
      setError(null);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not load the tokens.');
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once signed in
    if (member) void load();
  }, [member, load]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const made = await api<{ secret: string }>('/api/v1/auth/tokens', {
        method: 'POST',
        body: {
          label: label.trim(),
          ...(expiry ? { expiresInDays: Number(expiry) } : {}),
        },
      });
      setFresh(made.secret);
      setLabel('');
      await load();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not make the token.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setConfirming(null);
    setError(null);
    try {
      await api(`/api/v1/auth/tokens/${id}`, { method: 'DELETE' });
      await load();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not revoke the token.');
    }
  };

  const isEnded = (token: Token) => token.revokedAt !== null || token.expired;
  const live = (tokens ?? []).filter((token) => !isEnded(token));
  const ended = (tokens ?? []).filter(isEnded);

  const row = (token: Token) => {
    const state = token.revokedAt !== null ? 'Revoked' : token.expired ? 'Expired' : 'Active';
    return (
      <tr key={token.id} className={state === 'Active' ? undefined : 'is-ended'}>
        <th scope="row">{token.label || <span className="token-none">No note</span>}</th>
        <td>
          <span className={`token-state is-${state.toLowerCase()}`}>{state}</span>
        </td>
        <td>{day(token.createdAt)}</td>
        <td>{token.lastUsedAt ? day(token.lastUsedAt) : <span className="token-none">Never</span>}</td>
        <td>
          {token.expiresAt ? day(token.expiresAt) : <span className="token-none">Never</span>}
        </td>
        <td className="token-cell-action">
          {state === 'Active' &&
            (confirming === token.id ? (
              <span className="list-confirm">
                Revoke?
                <button
                  type="button"
                  className="studio-button danger"
                  aria-label={`Confirm revoking ${token.label || 'token'}`}
                  onClick={() => void revoke(token.id)}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className="studio-button"
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- the row's button is gone, so focus lands on the safe choice
                  autoFocus
                  onClick={() => setConfirming(null)}
                >
                  Keep
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="studio-button token-revoke"
                aria-label={`Revoke ${token.label || 'token'}`}
                onClick={() => setConfirming(token.id)}
              >
                Revoke
              </button>
            ))}
        </td>
      </tr>
    );
  };

  const table = (rows: Token[]) => (
    <table className="token-table">
      <thead>
        <tr>
          <th scope="col">Note</th>
          <th scope="col">Status</th>
          <th scope="col">Made</th>
          <th scope="col">Last used</th>
          <th scope="col">Ends</th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>{rows.map(row)}</tbody>
    </table>
  );

  return (
    <main className="studio-page studio-medium">
      <header className="page-head">
        <div>
          <h1>API tokens</h1>
          <p className="studio-muted">
            Let a script or another tool read from Cairn as you. A token reads what your account
            reads and can change nothing, and stops working as soon as you revoke it.
          </p>
        </div>
      </header>

      {member === null && (
        <p className="studio-muted">
          <Link href="/login?next=/settings/tokens">Sign in</Link> to create a token.
        </p>
      )}
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}

      {member && (
        <>
          <section className="token-form">
            <h2>New token</h2>
            <form
              className="token-row"
              onSubmit={(event) => {
                event.preventDefault();
                void create();
              }}
            >
              <label className="token-field">
                <span>Note</span>
                <input
                  className="studio-input"
                  value={label}
                  maxLength={120}
                  placeholder="What it is for (only you see this)"
                  onChange={(event) => setLabel(event.target.value)}
                />
              </label>
              <label className="token-field">
                <span>Ends</span>
                <select
                  className="studio-input"
                  value={expiry}
                  onChange={(event) => setExpiry(event.target.value)}
                >
                  {EXPIRY.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="studio-button primary" disabled={busy}>
                {busy ? 'Creating…' : 'Create token'}
              </button>
            </form>

          </section>

          <section className="token-list">
            <h2>
              Your tokens
              {live.length > 0 && <span className="token-count">{live.length} active</span>}
            </h2>
            {tokens === null ? (
              <p className="token-empty">Loading…</p>
            ) : live.length === 0 ? (
              <p className="token-empty">
                No active tokens. Create one above, then send it as{' '}
                <code>Authorization: Bearer …</code> with each request.
              </p>
            ) : (
              table(live)
            )}
            {ended.length > 0 && (
              <>
                <button
                  type="button"
                  className="token-toggle"
                  aria-expanded={showEnded}
                  onClick={() => setShowEnded((open) => !open)}
                >
                  {showEnded ? 'Hide' : 'Show'} {ended.length} ended{' '}
                  {ended.length === 1 ? 'token' : 'tokens'}
                </button>
                {showEnded && table(ended)}
              </>
            )}
          </section>
        </>
      )}
      {fresh && <NewToken secret={fresh} onClose={() => setFresh(null)} />}
    </main>
  );
}
