'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { api, ApiError } from './api';

/**
 * Who is looking at the studio.
 *
 * `undefined` while the first check is in flight, `null` for a reader, a user
 * for an editor. A viewer is signed in but is not an editor: they are `member`
 * and, for everything that gates on `user`, still a reader. `unavailable` carries the reason the query store cannot be
 * reached at all — usually that APP_DATABASE_URL is not set — so every page can
 * say so instead of failing piecemeal.
 */

export type SessionUser = {
  username: string;
  email?: string | null;
  role: 'viewer' | 'editor' | 'admin';
};

type SessionState = {
  /** The signed-in editor or admin: what edit controls gate on. */
  user: SessionUser | null | undefined;
  /** Whoever is signed in, of any role. */
  member: SessionUser | null | undefined;
  unavailable: string | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionState>({
  user: undefined,
  member: undefined,
  unavailable: null,
  refresh: async () => undefined,
  signOut: async () => undefined,
});

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [member, setMember] = useState<SessionUser | null | undefined>(
    undefined,
  );
  const [unavailable, setUnavailable] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const session = await api<{ user: SessionUser | null }>(
        '/api/v1/auth/session',
      );
      setMember(session.user);
      // The session route never fails for a missing app database, so ask a
      // route that does, once, to learn whether the store is usable at all.
      await api('/api/v1/queries?kind=fragment');
      setUnavailable(null);
    } catch (error) {
      setMember((current) => current ?? null);
      if (error instanceof ApiError && error.status === 503) {
        setUnavailable(error.message);
      }
    }
  }, []);

  const signOut = useCallback(async () => {
    await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
    setMember(null);
  }, []);

  useEffect(() => {
    let live = true;
    api<{ user: SessionUser | null }>('/api/v1/auth/session')
      .then((session) => live && setMember(session.user))
      .catch(() => live && setMember(null));
    // The session route never fails for a missing app database, so ask a
    // route that does, once, to learn whether the store is usable at all.
    api('/api/v1/queries?kind=fragment').catch((error: unknown) => {
      if (live && error instanceof ApiError && error.status === 503) {
        setUnavailable(error.message);
      }
    });
    return () => {
      live = false;
    };
  }, []);

  const user =
    member === undefined
      ? undefined
      : member?.role !== 'viewer'
        ? member
        : null;
  const value = useMemo(
    () => ({ user, member, unavailable, refresh, signOut }),
    [user, member, unavailable, refresh, signOut],
  );
  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  return useContext(SessionContext);
}

/** True once the check has finished and found an editor. */
export function useIsEditor(): boolean {
  return Boolean(useSession().user);
}
