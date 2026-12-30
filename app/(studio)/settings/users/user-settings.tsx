'use client';

import Link from 'next/link';
import { Fragment, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';

import { api, messageOf } from '../../api';
import { useSession } from '../../session';
import { initialsOf } from '../../initials';
import { ago } from '../../time';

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

const ROLES: Array<{ role: Role; title: string; text: string }> = [
  {
    role: 'viewer',
    title: 'Viewer',
    text: 'Reads everything that is not archived, private included. Edits nothing.',
  },
  {
    role: 'editor',
    title: 'Editor',
    text: 'Also writes queries, builds dashboards and runs SQL.',
  },
  {
    role: 'admin',
    title: 'Admin',
    text: 'Also manages these accounts and their roles.',
  },
];

const ACTION_TEXT: Record<string, string> = {
  'account.invite': 'added',
  'account.invite_link': 'issued an invitation link for',
  'account.reset_link': 'issued a reset link for',
  'account.accept': 'accepted the invitation of',
  'account.password_reset': 'reset the password of',
  'account.password_change': 'changed the password of',
  'account.role': 'changed the role of',
  'account.disable': 'disabled',
  'account.enable': 'enabled',
  'bundle.install': 'imported the bundle',
  'bundle.remove': 'removed the bundle',
  'embed.create': 'created an embed link for the dashboard',
  'embed.revoke': 'revoked an embed link of the dashboard',
  'query.visibility': 'changed who can see the query',
  'token.create': 'created an API token',
  'token.revoke': 'revoked an API token',
};

/** Parses lines like `a@b.org`, `a@b.org, editor` or `a@b.org editor`. */
function parseInvites(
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

const withoutKey = <T,>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

const label = (account: Account) => account.email ?? account.username;

const initials = (account: Account) => initialsOf(label(account));

const STATUS: Record<Account['status'], { text: string; badge: string }> = {
  active: { text: 'Active', badge: 'ready' },
  invited: { text: 'Waiting for a password', badge: 'pending' },
  disabled: { text: 'Disabled', badge: '' },
};

/**
 * Users: who may sign in and with which role. An admin lists email addresses
 * with a role; each gets a single-use link to open and choose a password,
 * which the admin passes on from the account's own row. Roles change at any
 * time.
 */
export function UserSettings() {
  const { member } = useSession();
  const isAdmin = member?.role === 'admin';
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [showAllAudit, setShowAllAudit] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [failures, setFailures] = useState<
    Array<{ email: string; error: string }>
  >([]);
  // The link each account was just given, shown in its own row.
  const [links, setLinks] = useState<Record<string, Issued>>({});
  const [copied, setCopied] = useState<string | null>(null);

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
      .catch(
        (failure: unknown) =>
          live && setError(messageOf(failure, 'The request failed.')),
      );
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
    } catch (failure) {
      setError(messageOf(failure, 'The request failed.'));
    }
  };

  const pending = parseInvites(text, role);

  const invite = async () => {
    if (!pending.length) return;
    setError(null);
    try {
      const { results } = await api<{ results: InviteResult[] }>(
        '/api/v1/admin/users',
        { method: 'POST', body: { users: pending } },
      );
      const issued: Record<string, Issued> = {};
      for (const result of results) {
        if (result.ok) issued[result.account.id] = result.link;
      }
      setLinks((current) => ({ ...current, ...issued }));
      setFailures(
        results.flatMap((result) =>
          result.ok ? [] : [{ email: result.email, error: result.error }],
        ),
      );
      // What failed stays in the box, to be fixed and sent again.
      setText(
        results
          .flatMap((result, index) =>
            result.ok
              ? []
              : [`${pending[index].email}, ${pending[index].role}`],
          )
          .join('\n'),
      );
      if (results.every((result) => result.ok)) setAdding(false);
      refresh();
    } catch (failure) {
      setError(messageOf(failure, 'The request failed.'));
    }
  };

  const issue = async (account: Account) => {
    setError(null);
    try {
      const { link } = await api<{ link: Issued }>(
        `/api/v1/admin/users/${account.id}/link`,
        { method: 'POST' },
      );
      setLinks((current) => ({ ...current, [account.id]: link }));
      refresh();
    } catch (failure) {
      setError(messageOf(failure, 'The request failed.'));
    }
  };

  const copy = async (account: Account, link: Issued) => {
    await navigator.clipboard.writeText(absolute(link.path));
    setCopied(account.id);
    setTimeout(() => setCopied((id) => (id === account.id ? null : id)), 2000);
  };

  const change = (account: Account, body: Record<string, unknown>) =>
    void attempt(() =>
      api(`/api/v1/admin/users/${account.id}`, { method: 'PATCH', body }),
    );

  const waiting = accounts?.filter((a) => a.status === 'invited').length ?? 0;
  const shownAudit = showAllAudit ? audit : audit.slice(0, 6);

  return (
    <main className="studio-page studio-medium">
      <header className="page-head">
        <div>
          <h1>Users</h1>
          <p className="studio-muted">
            Who may sign in, and what they may do. Invite people by email, hand
            each their link to choose a password, and change a role whenever you
            like: it applies at once.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            className="studio-button primary"
            onClick={() => setAdding(!adding)}
          >
            <UserPlus size={14} aria-hidden="true" /> Invite people
          </button>
        )}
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

      {isAdmin && adding && (
        <form
          className="studio-card account-add"
          onSubmit={(event) => {
            event.preventDefault();
            void invite();
          }}
        >
          <label className="account-field">
            <span>Email addresses</span>
            <textarea
              className="studio-input"
              rows={4}
              placeholder={'ana@example.org\nbo@example.org, editor'}
              value={text}
              onChange={(event) => setText(event.target.value)}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened on request
              autoFocus
            />
            <small>
              One per line. End a line with viewer, editor or admin to give that
              person another role than the one chosen below.
            </small>
          </label>
          {failures.length > 0 && (
            <ul className="account-failures" role="alert">
              {failures.map((failure) => (
                <li key={failure.email}>
                  <strong>{failure.email || 'Empty line'}</strong>{' '}
                  {failure.error}
                </li>
              ))}
            </ul>
          )}
          <fieldset className="account-roles">
            <legend>Role</legend>
            {ROLES.map((entry) => (
              <label
                key={entry.role}
                className={role === entry.role ? 'selected' : undefined}
              >
                <input
                  type="radio"
                  name="role"
                  value={entry.role}
                  checked={role === entry.role}
                  onChange={() => setRole(entry.role)}
                />
                <strong>{entry.title}</strong>
                <span>{entry.text}</span>
              </label>
            ))}
          </fieldset>
          <div className="account-actions">
            <button
              type="submit"
              className="studio-button primary"
              disabled={!pending.length}
            >
              {pending.length > 1
                ? `Create ${pending.length} accounts`
                : 'Create account'}
            </button>
            <button
              type="button"
              className="studio-button"
              onClick={() => {
                setAdding(false);
                setFailures([]);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {isAdmin && (
        <section className="account-section">
          <h2>
            People
            {accounts && (
              <span className="studio-muted">
                {accounts.length}{' '}
                {accounts.length === 1 ? 'account' : 'accounts'}
                {waiting > 0 && `, ${waiting} waiting for a password`}
              </span>
            )}
          </h2>
          <table className="query-table account-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Status</th>
                <th className="account-th-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts?.map((account) => {
                const link = links[account.id];
                const status = STATUS[account.status];
                return (
                  <Fragment key={account.id}>
                    <tr className={account.status === 'disabled' ? 'off' : ''}>
                      {/* oxlint-disable-next-line jsx-a11y/control-has-associated-label -- a cell, not a control: it holds the labelled ones */}
                      <td>
                        <div className="account-person">
                          <span className="account-avatar" aria-hidden="true">
                            {initials(account)}
                          </span>
                          <span>
                            <strong>{label(account)}</strong>
                            {account.managedByEnv && (
                              <small>Signs in with the shared password</small>
                            )}
                          </span>
                        </div>
                      </td>
                      <td>
                        <select
                          className="studio-input account-role"
                          aria-label={`Role of ${label(account)}`}
                          value={account.role}
                          disabled={account.managedByEnv}
                          title={
                            account.managedByEnv
                              ? 'Set by the environment'
                              : undefined
                          }
                          onChange={(event) =>
                            change(account, { role: event.target.value })
                          }
                        >
                          {ROLES.map((entry) => (
                            <option key={entry.role} value={entry.role}>
                              {entry.title}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <span className={`badge ${status.badge}`}>
                          {status.text}
                        </span>
                      </td>
                      <td>
                        <div className="account-row-actions">
                          {!account.managedByEnv &&
                            account.status !== 'disabled' && (
                              <button
                                type="button"
                                className="studio-button account-btn"
                                onClick={() => void issue(account)}
                              >
                                <KeyRound size={13} aria-hidden="true" />
                                {account.status === 'invited'
                                  ? 'New link'
                                  : 'Reset password'}
                              </button>
                            )}
                          {!account.managedByEnv && (
                            <button
                              type="button"
                              className="studio-button account-btn"
                              onClick={() =>
                                change(account, {
                                  disabled: account.status !== 'disabled',
                                })
                              }
                            >
                              {account.status === 'disabled' ? (
                                <UserCheck size={13} aria-hidden="true" />
                              ) : (
                                <UserX size={13} aria-hidden="true" />
                              )}
                              {account.status === 'disabled'
                                ? 'Enable'
                                : 'Disable'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {link && (
                      <tr className="account-link-row">
                        {/* oxlint-disable-next-line jsx-a11y/control-has-associated-label -- a cell, not a control: it holds the labelled ones */}
                        <td colSpan={4}>
                          <div className="account-link">
                            <p>
                              <strong>
                                {link.kind === 'invite'
                                  ? 'Invitation link'
                                  : 'Password reset link'}
                              </strong>{' '}
                              for {label(account)}. Send it to them: it works
                              once and expires{' '}
                              {new Date(link.expiresAt).toLocaleString()}. It
                              will not be shown again.
                            </p>
                            <div className="account-link-copy">
                              <input
                                className="studio-input mono"
                                readOnly
                                aria-label={`Link for ${label(account)}`}
                                value={absolute(link.path)}
                                onFocus={(event) =>
                                  event.currentTarget.select()
                                }
                              />
                              <button
                                type="button"
                                className="studio-button primary account-btn"
                                onClick={() => void copy(account, link)}
                              >
                                {copied === account.id ? (
                                  <Check size={13} aria-hidden="true" />
                                ) : (
                                  <Copy size={13} aria-hidden="true" />
                                )}
                                {copied === account.id ? 'Copied' : 'Copy link'}
                              </button>
                              <button
                                type="button"
                                className="studio-button account-btn"
                                aria-label="Hide link"
                                title="Hide link"
                                onClick={() =>
                                  setLinks((current) =>
                                    withoutKey(current, account.id),
                                  )
                                }
                              >
                                <X size={13} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {isAdmin && (
        <section className="account-section">
          <h2>Recent changes</h2>
          {!accounts ? (
            !error && <p className="studio-muted">Loading…</p>
          ) : audit.length === 0 ? (
            <p className="studio-muted">Nothing yet.</p>
          ) : (
            <>
              <ol className="account-audit">
                {shownAudit.map((entry) => (
                  <li key={entry.id}>
                    <time
                      dateTime={entry.at}
                      title={new Date(entry.at).toLocaleString()}
                    >
                      {ago(entry.at)}
                    </time>
                    <span>
                      <strong>{entry.actor}</strong>{' '}
                      {ACTION_TEXT[entry.action] ?? entry.action}{' '}
                      {/* A token's target is its id, which names nothing. */}
                      {!entry.action.startsWith('token.') && (
                        <strong>{entry.target}</strong>
                      )}
                      {entry.action === 'account.role' &&
                        `, from ${String(entry.detail.from)} to ${String(entry.detail.to)}`}
                    </span>
                  </li>
                ))}
              </ol>
              {audit.length > 6 && (
                <button
                  type="button"
                  className="studio-button account-btn"
                  onClick={() => setShowAllAudit(!showAllAudit)}
                >
                  {showAllAudit ? 'Show fewer' : `Show all ${audit.length}`}
                </button>
              )}
            </>
          )}
        </section>
      )}
    </main>
  );
}
