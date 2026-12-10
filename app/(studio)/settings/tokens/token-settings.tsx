'use client';

import { Check, Copy } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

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
  const [copied, setCopied] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);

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
    setError(null);
    try {
      await api(`/api/v1/auth/tokens/${id}`, { method: 'DELETE' });
      await load();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not revoke the token.');
    }
  };

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied((current) => (current === what ? null : current)), 1500);
    } catch {
      setError('Copying is not allowed here. Select the text and copy it.');
    }
  };

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const example = fresh
    ? `curl -H "Authorization: Bearer ${fresh}" \\\n  ${origin}/api/v1/dashboards`
    : '';
  const isEnded = (token: Token) => token.revokedAt !== null || token.expired;
  const live = (tokens ?? []).filter((token) => !isEnded(token));
  const ended = (tokens ?? []).filter(isEnded);

  const row = (token: Token) => {
    const state = token.revokedAt !== null ? 'Revoked' : token.expired ? 'Expired' : 'Active';
    return (
      <li key={token.id} className={state === 'Active' ? undefined : 'is-ended'}>
        <div className="token-item">
          <div className="token-item-head">
            <strong>{token.label || 'No note'}</strong>
            <span className={`token-state is-${state.toLowerCase()}`}>{state}</span>
          </div>
          <small>
            Made {day(token.createdAt)}
            {' · '}
            {token.lastUsedAt ? `last used ${day(token.lastUsedAt)}` : 'never used'}
            {token.expiresAt && state === 'Active' ? ` · ends ${day(token.expiresAt)}` : ''}
          </small>
        </div>
        {state === 'Active' && (
          <button
            type="button"
            className="studio-button token-revoke"
            onClick={() => void revoke(token.id)}
          >
            Revoke
          </button>
        )}
      </li>
    );
  };

  return (
    <main className="studio-page studio-medium">
      <header className="page-head">
        <div>
          <h1>API tokens</h1>
          <p className="studio-muted">
            For scripts and other tools that read from Cairn. A token reads what your account
            reads, private items included, and can change nothing: any request that is not a
            read is refused. Disable or demote the account, or revoke the token, and it stops on
            its next request.
          </p>
        </div>
      </header>

      {member === null && (
        <p className="studio-muted">
          <Link href="/login?next=/settings/tokens">Sign in</Link> to make a token.
        </p>
      )}
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}

      {member && (
        <>
          <form
            className="studio-card token-form"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <h2>New token</h2>
            <div className="token-row">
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
                {busy ? 'Making…' : 'Make token'}
              </button>
            </div>

            {fresh && (
              <section className="token-fresh" aria-live="polite">
                <header>
                  <strong>Your token</strong>
                  <span className="token-once">Shown once</span>
                </header>
                <div className="token-field">
                  <div className="token-fieldhead">
                    <span>Token</span>
                    <button
                      type="button"
                      className="studio-button"
                      onClick={() => void copy('token', fresh)}
                    >
                      {copied === 'token' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                      {copied === 'token' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <textarea
                    className="studio-input mono"
                    readOnly
                    rows={2}
                    value={fresh}
                    aria-label="Token"
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </div>
                <div className="token-field">
                  <div className="token-fieldhead">
                    <span>Try it</span>
                    <button
                      type="button"
                      className="studio-button"
                      onClick={() => void copy('example', example)}
                    >
                      {copied === 'example' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                      {copied === 'example' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <textarea
                    className="studio-input mono"
                    readOnly
                    rows={3}
                    value={example}
                    aria-label="Example request"
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </div>
                <p className="token-hint">
                  It is not kept and cannot be shown again. Treat it like a password.
                </p>
              </section>
            )}
          </form>

          <section className="studio-card token-list">
            <h2>
              Active tokens
              {live.length > 0 && <span className="token-count">{live.length}</span>}
            </h2>
            {tokens === null ? (
              <p className="token-empty">Loading…</p>
            ) : live.length === 0 ? (
              <p className="token-empty">No active tokens.</p>
            ) : (
              <ul className="token-list">{live.map(row)}</ul>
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
                {showEnded && <ul className="token-list">{ended.map(row)}</ul>}
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
