'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { KeyRound } from 'lucide-react';

import { api, ApiError } from '../api';
import { useSession } from '../session';

const MIN_LENGTH = 12;

type Preview = { kind: 'invite' | 'reset'; email: string };

/** Where an invitation or reset link lands: choose a password, and you are in. */
export function AcceptForm({ token }: { token: string }) {
  const router = useRouter();
  const { refresh } = useSession();
  const [preview, setPreview] = useState<Preview | 'dead' | null>(null);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Which field the message is about: a mismatch is on the second one.
  const [errorField, setErrorField] = useState<'password' | 'again'>(
    'password',
  );
  const errorId = useId();

  useEffect(() => {
    let live = true;
    api<Preview>(`/api/v1/auth/accept?token=${encodeURIComponent(token)}`)
      .then((answer) => live && setPreview(answer))
      .catch(() => live && setPreview('dead'));
    return () => {
      live = false;
    };
  }, [token]);

  const submit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (password !== again) {
      setErrorField('again');
      setError('The two passwords differ.');
      return;
    }
    setBusy(true);
    setErrorField('password');
    setError(null);
    try {
      await api('/api/v1/auth/accept', {
        method: 'POST',
        body: { token, password },
      });
      await refresh();
      router.push('/');
    } catch (failure) {
      setError(
        failure instanceof ApiError ? failure.message : 'Could not save.',
      );
      setBusy(false);
    }
  };

  return (
    <main className="studio-page studio-narrow">
      {preview === 'dead' ? (
        <div className="studio-card login-card">
          <h1>This link no longer works</h1>
          <p className="studio-muted">
            It has expired or was already used. Ask whoever sent it for a new
            one.
          </p>
        </div>
      ) : (
        <form
          className="studio-card login-card"
          onSubmit={(event) => void submit(event)}
        >
          <h1>
            <KeyRound size={18} aria-hidden="true" />{' '}
            {preview?.kind === 'reset' ? 'Reset your password' : 'Welcome'}
          </h1>
          {preview && (
            <p className="studio-muted">
              Choose a password for <strong>{preview.email}</strong>, at least{' '}
              {MIN_LENGTH} characters.
            </p>
          )}
          <label className="studio-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={MIN_LENGTH}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={
                error && errorField === 'password' ? true : undefined
              }
              aria-describedby={
                error && errorField === 'password' ? errorId : undefined
              }
              required
            />
          </label>
          <label className="studio-field">
            <span>Again</span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={MIN_LENGTH}
              value={again}
              onChange={(event) => setAgain(event.target.value)}
              aria-invalid={error && errorField === 'again' ? true : undefined}
              aria-describedby={
                error && errorField === 'again' ? errorId : undefined
              }
              required
            />
          </label>
          {error && (
            <p id={errorId} className="studio-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="studio-button primary"
            type="submit"
            disabled={busy || !preview || password.length < MIN_LENGTH}
          >
            {busy ? 'Saving…' : 'Save and sign in'}
          </button>
        </form>
      )}
    </main>
  );
}
