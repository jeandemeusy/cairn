'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { KeyRound } from 'lucide-react';

import { api, ApiError } from '../api';
import { useSession } from '../session';

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const { refresh } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorId = useId();

  const submit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/v1/auth/login', {
        method: 'POST',
        body: email.trim() ? { username: email, password } : { password },
      });
      await refresh();
      router.push(next);
    } catch (failure) {
      setError(
        failure instanceof ApiError ? failure.message : 'Could not sign in.',
      );
      setBusy(false);
    }
  };

  return (
    <main className="studio-page studio-narrow">
      <form
        className="studio-card login-card"
        onSubmit={(event) => void submit(event)}
      >
        <h1>
          <KeyRound size={18} aria-hidden="true" /> Sign in
        </h1>
        <p className="studio-muted">
          Reading what is public needs nothing. Signing in lets you see what is
          private and, with the right role, write and run queries and build
          dashboards.
        </p>
        <label className="studio-field">
          <span>Email</span>
          <input
            type="email"
            autoComplete="username"
            placeholder="Leave empty to sign in as the super admin"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the page's only purpose
            autoFocus
          />
        </label>
        <label className="studio-field">
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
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
          disabled={busy || !password}
        >
          {busy ? 'Checking…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
