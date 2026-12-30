import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

import type { PoolClient } from 'pg';

import { HttpError, badRequest, notFound } from '../api/errors';
import { limitPasswordChange } from '../api/rate-limit';
import { appDb, transaction } from '../db/app';
import { revokeTokens } from './api-tokens';
import { recordAudit, type Actor } from './audit';
import { hashPassword, verifyNothing, verifyPassword } from './password';
import {
  addressBucket,
  attemptSucceeded,
  clientIp,
  endAllSessions,
  hashVariable,
  openSession,
  reserveAttempt,
  type Principal,
  type Role,
} from './session';

/**
 * The accounts an administrator manages: who may sign in, with which role.
 *
 * An administrator lists email addresses with a role. Each becomes an account
 * with no password and a single-use link that lets its owner choose one; how
 * the link reaches them is up to whoever issued it. The same kind of link
 * resets a forgotten password. Roles change at any time and apply to the
 * next request. Every change is written to the audit log in the same
 * transaction.
 */

export const ROLES: Role[] = ['viewer', 'editor', 'admin'];
/** How long a link works. */
export const LINK_HOURS = 48;
export const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 1024;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AccountStatus = 'active' | 'invited' | 'disabled';

export type Account = {
  id: string;
  username: string;
  email: string | null;
  role: Role;
  status: AccountStatus;
  /** Its password comes from the environment, so nothing here changes it. */
  managedByEnv: boolean;
  createdAt: string;
};

type AccountRow = {
  id: string;
  username: string;
  email: string | null;
  role: Role;
  password_hash: string | null;
  managed_by_env: boolean;
  disabled_at: Date | null;
  created_at: Date;
};

const COLUMNS = `id, username, email, role, password_hash, managed_by_env, disabled_at, created_at`;

function toAccount(row: AccountRow): Account {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    role: row.role,
    status: row.disabled_at
      ? 'disabled'
      : row.password_hash
        ? 'active'
        : 'invited',
    managedByEnv: row.managed_by_env,
    createdAt: row.created_at.toISOString(),
  };
}

const actorOf = (principal: Principal): Actor => ({
  userId: principal.userId,
  name: principal.username,
});

export function normalizeEmail(value: unknown): string {
  if (typeof value !== 'string') throw badRequest('email must be a string');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) {
    throw badRequest(`"${value.slice(0, 80)}" is not an email address`);
  }
  return email;
}

export function parseRole(value: unknown): Role {
  if (typeof value !== 'string' || !ROLES.includes(value as Role)) {
    throw badRequest(`role must be one of ${ROLES.join(', ')}`);
  }
  return value as Role;
}

export async function listAccounts(): Promise<Account[]> {
  const db = await appDb();
  const { rows } = await db.query<AccountRow>(
    `SELECT ${COLUMNS} FROM users
     ORDER BY disabled_at IS NOT NULL, role = 'admin' DESC, coalesce(email, username)`,
  );
  return rows.map(toAccount);
}

/** A username for an account known by its email: the part before the @. */
async function freeUsername(
  client: Pick<PoolClient, 'query'>,
  email: string,
): Promise<string> {
  const base =
    email
      .split('@')[0]
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[^a-z0-9]+/, '')
      .slice(0, 40) || 'user';
  const { rows } = await client.query<{ username: string }>(
    'SELECT username FROM users WHERE username = $1 OR username LIKE $2',
    [base, `${base.replace(/[\\%_]/g, '\\$&')}-%`],
  );
  const taken = new Set(rows.map((row) => row.username));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }
}

function newToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: createHash('sha256').update(token).digest() };
}

export type Issued = {
  accountId: string;
  email: string | null;
  kind: 'invite' | 'reset';
  /** The path the account's owner opens; the caller adds the origin. */
  path: string;
  expiresAt: string;
};

/** Replaces any unused link of the account with a fresh one. */
async function issueLinkIn(
  client: PoolClient,
  actor: Actor,
  account: { id: string; email: string | null; username: string },
  kind: 'invite' | 'reset',
): Promise<Issued> {
  const { token, hash } = newToken();
  const expiresAt = new Date(Date.now() + LINK_HOURS * 3_600_000);
  await client.query(
    'DELETE FROM user_links WHERE user_id = $1 AND used_at IS NULL',
    [account.id],
  );
  await client.query(
    `INSERT INTO user_links (user_id, kind, token_hash, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [account.id, kind, hash, expiresAt, actor.userId],
  );
  await recordAudit(
    client,
    actor,
    `account.${kind}_link`,
    account.email ?? account.username,
    {
      expiresAt: expiresAt.toISOString(),
    },
  );
  return {
    accountId: account.id,
    email: account.email,
    kind,
    path: `/accept?token=${token}`,
    expiresAt: expiresAt.toISOString(),
  };
}

export type InviteResult =
  | { email: string; ok: true; account: Account; link: Issued }
  | { email: string; ok: false; error: string };

/**
 * Adds accounts for a list of addresses. One bad line does not stop the
 * others: each answers for itself.
 */
export async function inviteAccounts(
  principal: Principal,
  entries: Array<{ email: unknown; role: unknown }>,
): Promise<InviteResult[]> {
  if (!entries.length) throw badRequest('Give at least one address.');
  if (entries.length > 100) throw badRequest('At most 100 addresses at once.');
  const actor = actorOf(principal);
  const results: InviteResult[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    let email = typeof entry.email === 'string' ? entry.email : '';
    try {
      email = normalizeEmail(entry.email);
      const role = parseRole(entry.role);
      if (seen.has(email)) throw new HttpError(409, 'Listed twice.');
      seen.add(email);
      results.push(
        await transaction(async (client) => {
          const existing = await client.query(
            'SELECT 1 FROM users WHERE email = $1',
            [email],
          );
          if (existing.rowCount) {
            throw new HttpError(409, 'An account with this email exists.');
          }
          const username = await freeUsername(client, email);
          const { rows } = await client.query<AccountRow>(
            `INSERT INTO users (username, email, role) VALUES ($1, $2, $3)
             RETURNING ${COLUMNS}`,
            [username, email, role],
          );
          const account = rows[0];
          await recordAudit(client, actor, 'account.invite', email, { role });
          const link = await issueLinkIn(client, actor, account, 'invite');
          return {
            email,
            ok: true as const,
            account: toAccount(account),
            link,
          };
        }),
      );
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      results.push({ email, ok: false, error: error.message });
    }
  }
  return results;
}

/** Whether, with `except` out of the picture, an active administrator remains. */
async function anotherAdmin(
  client: PoolClient,
  except: string,
): Promise<boolean> {
  // Every administrator is locked, so two changes that would each leave the
  // other as the last one cannot both go through.
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM users
     WHERE role = 'admin' AND disabled_at IS NULL AND password_hash IS NOT NULL
     FOR NO KEY UPDATE`,
  );
  return rows.some((row) => row.id !== except);
}

/** Changes an account's role, or disables or re-enables it. */
export async function updateAccount(
  principal: Principal,
  id: string,
  change: { role?: unknown; disabled?: unknown },
): Promise<Account> {
  const actor = actorOf(principal);
  const role = change.role === undefined ? undefined : parseRole(change.role);
  if (change.disabled !== undefined && typeof change.disabled !== 'boolean') {
    throw badRequest('disabled must be true or false');
  }
  const disabled = change.disabled as boolean | undefined;
  if (role === undefined && disabled === undefined) {
    throw badRequest('Nothing to change.');
  }
  return transaction(async (client) => {
    const { rows } = await client.query<AccountRow>(
      `SELECT ${COLUMNS} FROM users WHERE id = $1 FOR NO KEY UPDATE`,
      [id],
    );
    const before = rows[0];
    if (!before) throw notFound('No such account');
    if (before.managed_by_env) {
      throw new HttpError(
        409,
        `This account is managed by the environment; change ${hashVariable()} instead.`,
      );
    }
    const label = before.email ?? before.username;
    const losesAdmin =
      before.role === 'admin' &&
      ((role !== undefined && role !== 'admin') || disabled === true);
    if (losesAdmin && !(await anotherAdmin(client, id))) {
      throw new HttpError(409, 'This is the last administrator.');
    }
    if (role !== undefined && role !== before.role) {
      await client.query(
        'UPDATE users SET role = $2, updated_at = now() WHERE id = $1',
        [id, role],
      );
      await recordAudit(client, actor, 'account.role', label, {
        from: before.role,
        to: role,
      });
    }
    if (disabled !== undefined && disabled !== Boolean(before.disabled_at)) {
      await client.query(
        `UPDATE users SET disabled_at = CASE WHEN $2 THEN now() END, updated_at = now()
         WHERE id = $1`,
        [id, disabled],
      );
      if (disabled) {
        await client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
        // Enabling it again must not bring back what was made before.
        await revokeTokens(client, id);
      }
      await recordAudit(
        client,
        actor,
        disabled ? 'account.disable' : 'account.enable',
        label,
      );
    }
    const after = await client.query<AccountRow>(
      `SELECT ${COLUMNS} FROM users WHERE id = $1`,
      [id],
    );
    return toAccount(after.rows[0]);
  });
}

/**
 * A fresh link for an account: an invitation while it has no password, a
 * reset once it has one. Any earlier unused link stops working.
 */
export async function issueLink(
  principal: Principal,
  id: string,
): Promise<Issued> {
  return transaction(async (client) => {
    const { rows } = await client.query<AccountRow>(
      `SELECT ${COLUMNS} FROM users WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const account = rows[0];
    if (!account) throw notFound('No such account');
    if (account.managed_by_env) {
      throw new HttpError(
        409,
        `This account is managed by the environment; change ${hashVariable()} instead.`,
      );
    }
    if (account.disabled_at) {
      throw new HttpError(409, 'Enable the account before issuing a link.');
    }
    return issueLinkIn(
      client,
      actorOf(principal),
      account,
      account.password_hash ? 'reset' : 'invite',
    );
  });
}

type LinkRow = {
  id: string;
  kind: 'invite' | 'reset';
  user_id: string;
  email: string | null;
  username: string;
};

const LIVE_LINK = `
  SELECT l.id, l.kind, l.user_id, u.email, u.username
  FROM user_links l JOIN users u ON u.id = l.user_id
  WHERE l.token_hash = $1 AND l.used_at IS NULL AND l.expires_at > now()
    AND u.disabled_at IS NULL AND NOT u.managed_by_env`;

const hashOf = (token: string) => createHash('sha256').update(token).digest();

/** What a link is for, if it still works. Reveals nothing about a dead one. */
export async function previewLink(
  token: string,
): Promise<{ kind: 'invite' | 'reset'; email: string | null }> {
  const db = await appDb();
  const { rows } = await db.query<LinkRow>(LIVE_LINK, [hashOf(token)]);
  if (!rows[0])
    throw new HttpError(404, 'This link has expired or was already used.');
  return { kind: rows[0].kind, email: rows[0].email ?? rows[0].username };
}

/** The rules a chosen password must meet, however it is chosen. */
function assertPasswordRules(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw badRequest(
      `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`,
    );
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw badRequest('That password is too long.');
  }
}

/**
 * Sets the account's password from a link, spends the link, ends the
 * account's other sessions and signs the owner in.
 */
export async function acceptLink(
  token: string,
  password: string,
  request: Request,
): Promise<{
  principal: Principal;
  session: { token: string; expiresAt: Date };
}> {
  // A dead link is refused before any hashing: scrypt is deliberately costly,
  // and a caller with no valid link must not be able to make the server pay
  // for it. The link is looked up again, locked, in the transaction below.
  await previewLink(token);
  assertPasswordRules(password);
  const hash = await hashPassword(password);
  return transaction(async (client) => {
    // The account before the link, the order every other change locks them in.
    const { rows: found } = await client.query<LinkRow>(LIVE_LINK, [
      hashOf(token),
    ]);
    if (found[0]) {
      await client.query(
        'SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE',
        [found[0].user_id],
      );
    }
    const { rows } = await client.query<LinkRow>(
      `${LIVE_LINK} FOR UPDATE OF l`,
      [hashOf(token)],
    );
    const link = rows[0];
    if (!link)
      throw new HttpError(404, 'This link has expired or was already used.');
    await client.query('UPDATE user_links SET used_at = now() WHERE id = $1', [
      link.id,
    ]);
    const { rows: updated } = await client.query<{ role: Role }>(
      `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1
       RETURNING role`,
      [link.user_id, hash],
    );
    await client.query('DELETE FROM sessions WHERE user_id = $1', [
      link.user_id,
    ]);
    // A new password is how a stolen account is taken back: its tokens go too.
    await revokeTokens(client, link.user_id);
    const label = link.email ?? link.username;
    await recordAudit(
      client,
      { userId: link.user_id, name: link.username },
      link.kind === 'invite' ? 'account.accept' : 'account.password_reset',
      label,
    );
    const session = await openSession(link.user_id, request, undefined, client);
    return {
      principal: {
        userId: link.user_id,
        username: link.username,
        email: link.email,
        role: updated[0].role,
      },
      session,
    };
  });
}

/** Whether the account's password is the environment's, and so not set here. */
export async function passwordSource(
  principal: Principal,
): Promise<{ managedByEnv: boolean; variable: string | null }> {
  const db = await appDb();
  const { rows } = await db.query<{ managed_by_env: boolean }>(
    'SELECT managed_by_env FROM users WHERE id = $1',
    [principal.userId],
  );
  const managedByEnv = rows[0]?.managed_by_env ?? false;
  return { managedByEnv, variable: managedByEnv ? hashVariable() : null };
}

/**
 * Changes the signed-in account's own password. The current one is required,
 * and a wrong one counts against the login throttle, so this is no second way
 * to guess it. Everything opened with the old password ends: sessions, API
 * tokens and unused links. The caller gets a new session in place of its own.
 */
export async function changePassword(
  principal: Principal,
  current: string,
  password: string,
  request: Request,
): Promise<{ token: string; expiresAt: Date }> {
  const notChanged = () =>
    new HttpError(
      409,
      'Your password was not changed. Reload the page and try again.',
    );
  const wrong = () => new HttpError(403, 'The current password is wrong.');
  const db = await appDb();
  const { rows } = await db.query<AccountRow>(
    `SELECT ${COLUMNS} FROM users WHERE id = $1 AND disabled_at IS NULL`,
    [principal.userId],
  );
  const account = rows[0];
  if (!account) throw notChanged();
  if (account.managed_by_env) {
    throw new HttpError(
      409,
      `This account is managed by the environment; change ${hashVariable()} instead.`,
    );
  }
  assertPasswordRules(password);
  if (current.length > MAX_PASSWORD_LENGTH) throw wrong();

  const ip = clientIp(request);
  // Counted, and refused when over the limit, before any hashing.
  const attempt = await reserveAttempt(
    addressBucket(ip),
    account.email ?? account.username,
  );
  const valid = account.password_hash
    ? await verifyPassword(current, account.password_hash)
    : await verifyNothing(current);
  if (!valid) throw wrong();
  await attemptSucceeded(attempt);
  // Counted only here, so that whoever holds a session but not the password
  // cannot use up the owner's changes.
  limitPasswordChange(account.id);
  // Only now, so that the answer says nothing to whoever does not know it.
  if (password.normalize('NFKC') === current.normalize('NFKC')) {
    throw badRequest('Choose a password different from the current one.');
  }

  const hash = await hashPassword(password);
  return transaction(async (client) => {
    // The account before its links, the order issueLink locks them in. NO KEY,
    // so that an audit entry naming the account, as revoking a token writes,
    // does not wait for this lock while holding a row this needs.
    const { rows: locked } = await client.query<AccountRow>(
      `SELECT ${COLUMNS} FROM users WHERE id = $1 FOR NO KEY UPDATE`,
      [account.id],
    );
    const now = locked[0];
    // Disabled, or given another password, since the current one was checked.
    if (
      !now ||
      now.disabled_at ||
      now.managed_by_env ||
      now.password_hash !== account.password_hash
    ) {
      throw notChanged();
    }
    // Signed out meanwhile: the request no longer speaks for the account.
    if (!(await endAllSessions(client, account.id, request))) {
      throw notChanged();
    }
    await client.query(
      'UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1',
      [account.id, hash],
    );
    await client.query(
      'DELETE FROM user_links WHERE user_id = $1 AND used_at IS NULL',
      [account.id],
    );
    await revokeTokens(client, account.id);
    await recordAudit(
      client,
      actorOf(principal),
      'account.password_change',
      account.email ?? account.username,
    );
    return openSession(account.id, request, ip, client);
  });
}
