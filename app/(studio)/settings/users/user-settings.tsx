'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Copy, KeyRound, UserPlus } from 'lucide-react';

import { api, ApiError } from '../../api';
import { useSession } from '../../session';

type Role = 'viewer' | 'editor' | 'admin';

type Account = {
  id: string;
  username: string;
  email: string | null;
  role: Role;
  status: 'active' | 'invited' | 'disabled';
  managedByEnv: boolean;
  createdAt: string;
};

type Issued = {
  accountId: string;
  email: string | null;
  kind: 'invite' | 'reset';
  path: string;
  expiresAt: string;
};

type InviteResult =
  | { email: string; ok: true; account: Account; link: Issued }
  | { email: string; ok: false; error: string };

type AuditEntry = {
  id: string;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  detail: Record<string, unknown>;
};

const ROLE_TEXT: Record<Role, string> = {
  viewer: 'Viewer: reads everything not archived, edits nothing',
  editor: 'Editor: also writes queries and builds dashboards',
  admin: 'Admin: also manages these accounts',
};

const ACTION_TEXT: Record<string, string> = {
  'account.invite': 'added',
  'account.invite_link': 'issued an invitation link for',
  'account.reset_link': 'issued a reset link for',
  'account.accept': 'accepted the invitation of',
  'account.password_reset': 'reset the password of',
  'account.role': 'changed the role of',
  'account.disable': 'disabled',
  'account.enable': 'enabled',
};

/** Parses lines like `a@b.org`, `a@b.org, editor` or `a@b.org editor`. */
export function parseInvites(
  text: string,
  fallback: Role,
): Array<{ email: string; role: string }> {
  return text
    .split(/[\n;]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [email, role] = line.split(/[\s,]+/);
      return { email, role: role?.toLowerCase() ?? fallback };
    });
}

const absolute = (path: string) => `${window.location.origin}${path}`;

/**
 * Users: who may sign in and with which role. An admin lists email addresses
 * with a role; each gets a single-use link to open and choose a password,
 * which the admin passes on. Roles change at any time.
 */
export function UserSettings() {
  const { member } = useSession();
  const isAdmin = member?.role === 'admin';
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [links, setLinks] = useState<
    Array<{ label: string; link?: Issued; error?: string }>
  >([]);

  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    Promise.all([
      api<{ accounts: Account[] }>('/api/v1/admin/users'),
      api<{ entries: AuditEntry[] }>('/api/v1/admin/audit'),
    ])
      .then(([users, log]) => {
        if (!live) return;
        setAccounts(users.accounts);
        setAudit(log.entries);
      })
      .catch((failure: ApiError) => live && setError(failure.message));
    return () => {
      live = false;
    };
  }, [isAdmin, revision]);

  const refresh = () => setRevision((value) => value + 1);
  const attempt = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
      refresh();
      return true;
    } catch (failure) {
      setError((failure as ApiError).message);
      return false;
    }
  };

  const invite = async () => {
    const users = parseInvites(text, role);
    if (!users.length) return;
    setError(null);
    try {
      const { results } = await api<{ results: InviteResult[] }>(
        '/api/v1/admin/users',
        { method: 'POST', body: { users } },
      );
      setLinks(
        results.map((result) =>
          result.ok
            ? { label: result.email, link: result.link }
            : { label: result.email, error: result.error },
        ),
      );
      // Keep only the lines that failed, to be fixed and sent again.
      setText(
        results
          .map((result, index) =>
            result.ok ? null : `${users[index].email}, ${users[index].role}`,
          )
          .filter(Boolean)
          .join('\n'),
      );
      refresh();
    } catch (failure) {
      setError((failure as ApiError).message);
    }
  };

  const issue = async (account: Account) => {
    setError(null);
    try {
      const { link } = await api<{ link: Issued }>(
        `/api/v1/admin/users/${account.id}/link`,
        { method: 'POST' },
      );
      setLinks([{ label: account.email ?? account.username, link }]);
      refresh();
    } catch (failure) {
      setError((failure as ApiError).message);
    }
  };

  const change = (account: Account, body: Record<string, unknown>) =>
    void attempt(() =>
      api(`/api/v1/admin/users/${account.id}`, { method: 'PATCH', body }),
    );

  return (
    <main className="studio-page studio-medium">
      <header className="page-head">
        <div>
          <h1>Users</h1>
          <p className="studio-muted">
            Who may sign in, and what they may do. Add email addresses with a
            role, then give each person their link: it lets them choose a
            password, works once and expires in two days. A role can be changed
            at any time and applies at once.
          </p>
        </div>
      </header>
      {member === null && (
        <p className="studio-muted">
          <Link href="/login?next=/settings/users">Sign in</Link> as an admin to
          manage users.
        </p>
      )}
      {member && !isAdmin && (
        <p className="studio-muted">Only an admin can manage users.</p>
      )}
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}

      {isAdmin && (
        <>
          <form
            className="studio-card account-add"
            onSubmit={(event) => {
              event.preventDefault();
              void invite();
            }}
          >
            <label>
              <span>Email addresses, one per line</span>
              <textarea
                className="studio-input"
                rows={4}
                placeholder={'ana@example.org\nbo@example.org, editor'}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <small>
                A line may end with a role (viewer, editor or admin); the others
                get the role below.
              </small>
            </label>
            <label>
              <span>Role</span>
              <select
                className="studio-input"
                value={role}
                onChange={(event) => setRole(event.target.value as Role)}
              >
                {(Object.keys(ROLE_TEXT) as Role[]).map((value) => (
                  <option key={value} value={value}>
                    {ROLE_TEXT[value]}
                  </option>
                ))}
              </select>
            </label>
            <div className="account-actions">
              <button
                type="submit"
                className="studio-button primary"
                disabled={!text.trim()}
              >
                <UserPlus size={14} aria-hidden="true" /> Add users
              </button>
            </div>
          </form>

          {links.length > 0 && (
            <section className="studio-card account-links" aria-live="polite">
              <h2>Links to hand over</h2>
              <p className="studio-muted">
                Shown once: they are not stored, only issued again.
              </p>
              <ul>
                {links.map((entry) => (
                  <li key={entry.label}>
                    <strong>{entry.label}</strong>
                    {entry.link ? (
                      <>
                        <input
                          className="studio-input mono"
                          readOnly
                          aria-label={`Link for ${entry.label}`}
                          value={absolute(entry.link.path)}
                          onFocus={(event) => event.currentTarget.select()}
                        />
                        <button
                          type="button"
                          className="studio-button"
                          onClick={() =>
                            void navigator.clipboard.writeText(
                              absolute(entry.link!.path),
                            )
                          }
                        >
                          <Copy size={14} aria-hidden="true" /> Copy
                        </button>
                      </>
                    ) : (
                      <span className="studio-error">{entry.error}</span>
                    )}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="studio-button"
                onClick={() => setLinks([])}
              >
                Done
              </button>
            </section>
          )}

          <section className="studio-card account-list">
            <table className="query-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {accounts?.map((account) => (
                  <tr key={account.id}>
                    <td>
                      <strong>{account.email ?? account.username}</strong>
                      {account.managedByEnv && (
                        <div className="studio-muted">
                          Shared password, set in the environment
                        </div>
                      )}
                    </td>
                    <td>
                      <select
                        className="studio-input"
                        aria-label={`Role of ${account.email ?? account.username}`}
                        value={account.role}
                        disabled={account.managedByEnv}
                        onChange={(event) =>
                          change(account, { role: event.target.value })
                        }
                      >
                        {(Object.keys(ROLE_TEXT) as Role[]).map((value) => (
                          <option key={value} value={value}>
                            {value}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {account.status === 'invited'
                        ? 'Invited, no password yet'
                        : account.status === 'disabled'
                          ? 'Disabled'
                          : 'Active'}
                    </td>
                    <td className="account-row-actions">
                      {!account.managedByEnv &&
                        account.status !== 'disabled' && (
                          <button
                            type="button"
                            className="studio-button"
                            onClick={() => void issue(account)}
                          >
                            <KeyRound size={14} aria-hidden="true" />{' '}
                            {account.status === 'invited'
                              ? 'New invitation link'
                              : 'Reset link'}
                          </button>
                        )}
                      {!account.managedByEnv && (
                        <button
                          type="button"
                          className="studio-button"
                          onClick={() =>
                            change(account, {
                              disabled: account.status !== 'disabled',
                            })
                          }
                        >
                          {account.status === 'disabled' ? 'Enable' : 'Disable'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="studio-card account-audit">
            <h2>Recent changes</h2>
            {audit.length === 0 ? (
              <p className="studio-muted">Nothing yet.</p>
            ) : (
              <ul>
                {audit.map((entry) => (
                  <li key={entry.id}>
                    <time dateTime={entry.at}>
                      {new Date(entry.at).toLocaleString()}
                    </time>{' '}
                    <strong>{entry.actor}</strong>{' '}
                    {ACTION_TEXT[entry.action] ?? entry.action}{' '}
                    <strong>{entry.target}</strong>
                    {entry.action === 'account.role' &&
                      `: ${String(entry.detail.from)} to ${String(entry.detail.to)}`}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
