'use client';

import Link from 'next/link';
import { useEffect, useId, useState } from 'react';

import { api, ApiError, messageOf } from '../../api';
import { useSession } from '../../session';

const MIN_LENGTH = 12;

type Source = { managedByEnv: boolean; variable: string | null };
type Field = 'current' | 'password' | 'again';

/** The form, apart so that it starts empty for whoever signs in. */
function PasswordForm({ name }: { name: string }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<{ field: Field | null; text: string } | null>(
    null,
  );
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const noteId = useId();

  const submit = async () => {
    setDone(false);
    if (password !== again) {
      setError({ field: 'again', text: 'The two new passwords differ.' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/api/v1/auth/password', {
        method: 'POST',
        body: { currentPassword: current, newPassword: password },
      });
      setCurrent('');
      setPassword('');
      setAgain('');
      setDone(true);
    } catch (failure) {
      const status = failure instanceof ApiError ? failure.status : 0;
      setError({
        // Only these two answers are about a field.
        field: status === 403 ? 'current' : status === 400 ? 'password' : null,
        text: messageOf(failure, 'Could not change the password.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const input = (
    field: Field,
    label: string,
    value: string,
    set: (next: string) => void,
  ) => (
    <label className="studio-field">
      <span>{label}</span>
      <input
        type="password"
        autoComplete={field === 'current' ? 'current-password' : 'new-password'}
        minLength={field === 'current' ? undefined : MIN_LENGTH}
        value={value}
        onChange={(event) => set(event.target.value)}
        aria-invalid={error?.field === field ? true : undefined}
        aria-describedby={error?.field === field ? errorId : undefined}
        required
      />
    </label>
  );

  return (
    <form
      className="profile-form"
      aria-describedby={noteId}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p id={noteId} className="studio-muted">
        Changing it signs you out everywhere else and revokes all your API
        tokens. This browser stays signed in. Use at least {MIN_LENGTH}{' '}
        characters.
      </p>
      {/* Tells a password manager which account the new password is for. */}
      <input type="text" autoComplete="username" value={name} readOnly hidden />
      {input('current', 'Current password', current, setCurrent)}
      {input('password', 'New password', password, setPassword)}
      {input('again', 'Repeat new password', again, setAgain)}
      {error && (
        <p id={errorId} className="studio-error" role="alert">
          {error.text}
        </p>
      )}
      <output className="studio-muted">
        {done &&
          'Password changed. Other sessions have ended and your API tokens are revoked.'}
      </output>
      <button
        className="studio-button primary"
        type="submit"
        disabled={busy || !current || password.length < MIN_LENGTH || !again}
      >
        {busy ? 'Saving…' : 'Change password'}
      </button>
    </form>
  );
}

/** What the signed-in account is, and the change of its own password. */
export function AccountSettings() {
  const { member } = useSession();
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = member ? (member.email ?? member.username) : null;

  useEffect(() => {
    if (!name) return;
    let live = true;
    api<Source>('/api/v1/auth/password')
      .then((answer) => {
        if (!live) return;
        setSource(answer);
        setError(null);
      })
      .catch(
        (failure: unknown) =>
          live && setError(messageOf(failure, 'Could not load the account.')),
      );
    return () => {
      live = false;
      setSource(null);
    };
  }, [name]);

  return (
    <main className="studio-page studio-medium">
      <header className="page-head">
        <div>
          <h1>Account</h1>
          <p className="studio-muted">Who you are signed in as.</p>
        </div>
      </header>

      {member === null && (
        <p className="studio-muted">
          <Link href="/login?next=/settings/account">Sign in</Link> to see your
          account.
        </p>
      )}
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}

      {member && name && (
        <>
          <section className="card profile-section">
            <h2>Profile</h2>
            <dl className="profile-facts">
              <dt>Email</dt>
              <dd>{member.email ?? `None (${member.username})`}</dd>
              <dt>Role</dt>
              <dd className="profile-role">{member.role}</dd>
            </dl>
          </section>

          <section className="card profile-section">
            <h2>Password</h2>
            {source?.managedByEnv ? (
              <p className="studio-muted">
                This account’s password comes from the server’s environment, so
                it cannot be changed here. Whoever runs Cairn changes{' '}
                <code>{source.variable}</code> and restarts it.
              </p>
            ) : (
              source && <PasswordForm key={name} name={name} />
            )}
          </section>

          <section className="card profile-section">
            <h2>API tokens</h2>
            <p className="studio-muted">
              Read-only access for scripts and other tools.{' '}
              <Link href="/settings/tokens">Manage API tokens</Link>
            </p>
          </section>
        </>
      )}
    </main>
  );
}
