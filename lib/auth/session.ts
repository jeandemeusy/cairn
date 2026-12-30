import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

import type { PoolClient } from 'pg';

import { HttpError } from '../api/errors';
import { appDb, transaction } from '../db/app';
import { bearerToken, principalForToken } from './api-tokens';
import { parseHash, verifyNothing, verifyPassword } from './password';

/**
 * Who is editing, and how they proved it.
 *
 * Editing is gated by a session, and a session is opened by `authenticate`.
 * Accounts are rows an administrator manages (lib/auth/accounts.ts), who sign
 * in with their email and a password they set from a link. One account,
 * `super-admin`, stays managed by CAIRN_SUPER_ADMIN_PASSWORD_HASH (or the
 * older CAIRN_EDITOR_PASSWORD_HASH): signed into with the password alone, it
 * is the way in when no one else can be.
 */

/** What an account may do: a viewer reads, an editor edits, an admin also manages accounts. */
export type Role = 'viewer' | 'editor' | 'admin';

export type Principal = {
  userId: string;
  username: string;
  /** What they sign in with; none for the environment-managed account. */
  email: string | null;
  role: Role;
  /** Acting through an API token, not a session: it may read and nothing else. */
  viaToken?: boolean;
};

/** Whether the account may change stored state. A viewer may not. */
export function canEdit(principal: Pick<Principal, 'role'>): boolean {
  return principal.role !== 'viewer';
}

export type Credentials = { username?: string; password: string };

/** The account the password-only sign-in opens. It was called `editor` before 0014. */
export const DEFAULT_USERNAME = 'super-admin';

/**
 * The variables that carry its password hash, preferred first. The second is the
 * name this account's variable had before it was renamed, and keeps working so a
 * deployment can change it when it likes.
 */
const HASH_VARIABLES = [
  'CAIRN_SUPER_ADMIN_PASSWORD_HASH',
  'CAIRN_EDITOR_PASSWORD_HASH',
] as const;

/**
 * The name of the variable the hash is read from: the first one that is present,
 * even when blank. A blank new variable therefore disables the account instead of
 * handing the decision back to a stale old one.
 */
export function hashVariable(): (typeof HASH_VARIABLES)[number] {
  return (
    HASH_VARIABLES.find((name) => process.env[name] !== undefined) ??
    HASH_VARIABLES[0]
  );
}

const SESSION_HOURS = 12;
const WINDOW_MINUTES = 15;
/** Failed logins allowed per address per window. */
const MAX_FAILURES_PER_IP = 10;
/**
 * Failed logins allowed from everywhere per window.
 *
 * With one shared password, the per-address limit alone does not stop a guesser
 * spread over many addresses. This caps the total guess rate at the cost of
 * locking everyone out for a few minutes during an attack — the right trade for
 * an editing interface nobody depends on minute to minute.
 */
const MAX_FAILURES_GLOBAL = 200;

export function sessionCookieName(): string {
  // __Host- binds the cookie to this exact origin over HTTPS: no Domain
  // attribute, path `/`, Secure. Browsers refuse it over plain HTTP, so local
  // development uses an ordinary name.
  return process.env.NODE_ENV === 'production'
    ? '__Host-cairn_session'
    : 'cairn_session';
}

let bootstrapped: Promise<void> | undefined;

/**
 * Keeps the `super-admin` account in step with its password hash variable.
 *
 * The environment is the source of truth for this one account: changing the
 * variable and restarting rotates the password, and unsetting it disables the
 * account, which also ends every session it held. A malformed hash is rejected
 * at this point rather than at the first login, where it would look like a
 * wrong password.
 */
export function ensureEnvUsers(): Promise<void> {
  bootstrapped ??= syncEnvUsers().catch((error: unknown) => {
    bootstrapped = undefined;
    throw error;
  });
  return bootstrapped;
}

/** The unmemoized sync behind `ensureEnvUsers`, run once per process. */
export async function syncEnvUsers(): Promise<void> {
  const db = await appDb();
  const variable = hashVariable();
  const hash = process.env[variable]?.trim() || null;
  if (hash && !parseHash(hash)) {
    throw new Error(
      hash.startsWith('scrypt') && !hash.includes(':')
        ? variable +
            ' looks truncated: the old `scrypt$…` form gets its `$` parts expanded by the env loader. Generate a new one with `npm run hash-password`.'
        : `${variable} is not a valid hash; generate one with \`npm run hash-password\``,
    );
  }
  const [current, former] = HASH_VARIABLES.map((name) =>
    process.env[name]?.trim(),
  );
  if (current !== undefined && former && current !== former) {
    console.warn(
      `${HASH_VARIABLES[0]} and ${HASH_VARIABLES[1]} are both set and differ: ${HASH_VARIABLES[0]} is used. Remove the old one.`,
    );
  }
  // A new password for the account the environment manages ends its tokens and
  // its sessions, as a reset does for any other: that is how a stolen account
  // is taken back. Both go in the transaction that stores the new hash, and
  // only when the hash really changed, so a restart with the same hash keeps
  // everyone signed in.
  const changed = `SELECT id FROM users
     WHERE username = $1 AND managed_by_env AND password_hash IS DISTINCT FROM $2::text`;
  await transaction(async (client) => {
    // Held first, so a login with the old password cannot add a session
    // between the sessions being ended and the new hash being stored.
    await client.query(
      'SELECT 1 FROM users WHERE username = $1 AND managed_by_env FOR NO KEY UPDATE',
      [DEFAULT_USERNAME],
    );
    await client.query(
      `UPDATE api_tokens SET revoked_at = now()
        WHERE revoked_at IS NULL AND user_id IN (${changed})`,
      [DEFAULT_USERNAME, hash],
    );
    await client.query(`DELETE FROM sessions WHERE user_id IN (${changed})`, [
      DEFAULT_USERNAME,
      hash,
    ]);
    await client.query(
      `INSERT INTO users (username, display_name, password_hash, role, managed_by_env, disabled_at)
       VALUES ($1, 'Super admin', $2, 'admin', TRUE, CASE WHEN $2::text IS NULL THEN now() END)
       ON CONFLICT (username) DO UPDATE SET
         password_hash = EXCLUDED.password_hash,
         disabled_at = CASE WHEN EXCLUDED.password_hash IS NULL THEN COALESCE(users.disabled_at, now()) END,
         updated_at = now()
       WHERE users.managed_by_env`,
      [DEFAULT_USERNAME, hash],
    );
  });
  // Any other environment-managed row is a leftover, for instance the `editor`
  // that a replica still on the previous image creates while a rollout or a
  // rollback is in flight. Nothing manages it any more, so it must not stay a way in.
  await db.query(
    `WITH stray AS (
       UPDATE users
          SET password_hash = NULL, disabled_at = COALESCE(disabled_at, now()), updated_at = now()
        WHERE managed_by_env AND username <> $1
        RETURNING id
     )
     DELETE FROM sessions WHERE user_id IN (SELECT id FROM stray)`,
    [DEFAULT_USERNAME],
  );
  if (!hash) {
    await db.query(
      `DELETE FROM sessions WHERE user_id IN (
         SELECT id FROM users WHERE username = $1 AND managed_by_env
       )`,
      [DEFAULT_USERNAME],
    );
  }
}

function tokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

/**
 * The caller's address, as the proxies in front of the app saw it.
 *
 * A route handler never sees the socket, so the address comes from headers,
 * and the client writes whatever it likes into them: only what a trusted
 * proxy added counts. Each proxy appends the address it received from to
 * X-Forwarded-For, so with CAIRN_TRUSTED_PROXIES proxies in front (1 by
 * default) the caller is the entry that many places from the right; anything
 * further left came from the client. CAIRN_CLIENT_IP_HEADER instead names a
 * header the proxy sets outright (`x-real-ip`, `cf-connecting-ip`). With 0
 * proxies, or a header that is missing, the answer is 'unknown': the read
 * limit and the login throttle put all such callers in one bucket.
 */
export function clientIp(request: Request): string {
  const named = process.env.CAIRN_CLIENT_IP_HEADER?.trim().toLowerCase();
  let address: string | undefined;
  if (named) {
    address = request.headers.get(named)?.trim();
  } else {
    const hops = Number.parseInt(process.env.CAIRN_TRUSTED_PROXIES ?? '1', 10);
    const entries = (request.headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (Number.isInteger(hops) && hops > 0 && entries.length >= hops) {
      address = entries[entries.length - hops];
    }
  }
  // An address, not whatever text a misconfigured proxy passed along.
  return address && /^[0-9a-f.:]{2,45}$/i.test(address) ? address : 'unknown';
}

/**
 * The key an address is counted under by the throttles. An IPv4-mapped IPv6
 * address counts as the IPv4 address, and any other IPv6 address as its /64,
 * since one subscriber usually holds a whole /64 and could otherwise pick a
 * fresh address for every attempt. Anything else is returned unchanged.
 */
export function addressBucket(address: string): string {
  if (!address.includes(':')) return address;
  const lower = address.toLowerCase();
  const dotted = /^(?:0{0,4}:){2,5}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted) return dotted[1];
  // A dotted IPv4 tail that is not the mapped form (64:ff9b::1.2.3.4) is two
  // more groups.
  const tail4 = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  const text = tail4
    ? `${tail4[1]}${((+tail4[2] << 8) | +tail4[3]).toString(16)}:${((+tail4[4] << 8) | +tail4[5]).toString(16)}`
    : lower;
  const halves = text.split('::');
  if (halves.length > 2) return address;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let groups: string[];
  if (halves.length === 2) {
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return address;
    groups = [...head, ...Array<string>(fill).fill('0'), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) {
    return address;
  }
  const words = groups.map((g) => Number.parseInt(g, 16));
  if (
    words.slice(0, 5).every((w) => w === 0) &&
    words[5] === 0xffff
  ) {
    return `${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
  }
  return `${words
    .slice(0, 4)
    .map((w) => w.toString(16))
    .join(':')}::/64`;
}

/**
 * Refuses an address that has failed too often.
 *
 * Runs on the client of the transaction that also records the attempt, behind
 * the advisory locks `reserveAttempt` takes.
 */
async function assertNotThrottled(
  db: Pick<PoolClient, 'query'>,
  ip: string,
  scope: 'address' | 'global',
): Promise<void> {
  const { rows } = await db.query<{ mine: string; everyone: string }>(
    `SELECT
       COUNT(*) FILTER (WHERE ip = $1) AS mine,
       COUNT(*) AS everyone
     FROM login_attempts
     WHERE NOT succeeded AND attempted_at > now() - make_interval(mins => $2)`,
    [ip, WINDOW_MINUTES],
  );
  const mine = Number(rows[0]?.mine ?? 0);
  const everyone = Number(rows[0]?.everyone ?? 0);
  let blocked = mine >= MAX_FAILURES_PER_IP;
  if (scope === 'global' && !blocked && everyone >= MAX_FAILURES_GLOBAL) {
    // A guesser spread over many addresses trips the global cap. An address
    // that signed in successfully in the last day is not locked out by it,
    // so an attack cannot keep the editors themselves from signing in.
    const { rows: known } = await db.query<{ known: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM login_attempts
         WHERE succeeded AND ip = $1 AND ip <> 'unknown'
           AND attempted_at > now() - interval '1 day'
       ) AS known`,
      [ip],
    );
    blocked = !known[0]?.known;
  }
  if (blocked) {
    throw new HttpError(429, 'Too many failed logins. Try again later.', {
      headers: { 'retry-after': String(WINDOW_MINUTES * 60) },
    });
  }
}

/** First key of the two-key advisory locks of the login throttle. */
const LOGIN_LOCK_NAMESPACE = 0x63_72_6e_6c; // 'crnl'

/**
 * Counts the attempt before any password work and returns its id.
 *
 * Counting, checking the budget and recording must not interleave between
 * requests: if the attempt were recorded only after the (slow) password check,
 * every request in a burst would see the same count and be verified. So the
 * transaction takes a lock per address, then (once the address passed its own
 * limit) one for the global cap, records
 * the attempt as failed and `authenticate` flips it once the password proved
 * right. The locks are held for these statements only, not for the hashing.
 */
export async function reserveAttempt(
  ip: string,
  username: string,
): Promise<string> {
  return transaction(async (client) => {
    // Always address first, then global. An address that is already over its
    // own limit is answered before the global lock, so a flood from it cannot
    // queue on that lock while holding pool connections.
    await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [
      LOGIN_LOCK_NAMESPACE,
      `address:${ip}`,
    ]);
    await assertNotThrottled(client, ip, 'address');
    await client.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [
      LOGIN_LOCK_NAMESPACE,
      'global',
    ]);
    await assertNotThrottled(client, ip, 'global');
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO login_attempts (ip, username, succeeded)
       VALUES ($1, $2, FALSE) RETURNING id::text`,
      [ip, username.slice(0, 64)],
    );
    return rows[0].id;
  });
}

/** Says a reserved attempt's password proved right. */
export async function attemptSucceeded(attempt: string): Promise<void> {
  const db = await appDb();
  await db.query('UPDATE login_attempts SET succeeded = TRUE WHERE id = $1', [
    attempt,
  ]);
}

/**
 * Checks credentials and opens a session.
 *
 * Returns the session token for the cookie. Every attempt is recorded, and a
 * wrong password, an unknown user and a disabled user all answer with the same
 * message after the same amount of work.
 */
export async function authenticate(
  credentials: Credentials,
  request: Request,
): Promise<{ token: string; principal: Principal; expiresAt: Date }> {
  await ensureEnvUsers();
  const db = await appDb();
  const ip = clientIp(request);
  const username = (credentials.username ?? DEFAULT_USERNAME)
    .trim()
    .toLowerCase();
  const attempt = await reserveAttempt(addressBucket(ip), username);

  const { rows } = await db.query<{
    id: string;
    username: string;
    email: string | null;
    role: Principal['role'];
    password_hash: string | null;
  }>(
    `SELECT id, username, email, role, password_hash FROM users
     WHERE (username = $1 OR email = $1) AND disabled_at IS NULL`,
    [username],
  );
  const user = rows[0];
  const valid = user?.password_hash
    ? await verifyPassword(credentials.password, user.password_hash)
    : await verifyNothing(credentials.password);

  if (!valid || !user?.password_hash) {
    throw new HttpError(401, 'Invalid credentials.');
  }

  // The attempt stays recorded as failed if the account changed meanwhile.
  const opened = await openSession(
    user.id,
    request,
    ip,
    undefined,
    user.password_hash,
  );
  await attemptSucceeded(attempt);
  return {
    ...opened,
    principal: {
      userId: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
    },
  };
}

/**
 * Starts a session for an account that has just proved who it is.
 *
 * `verified` is the hash the password was checked against, for a caller that
 * holds no lock on the account: the session opens only while the account still
 * has it and is enabled. FOR SHARE waits for a change in flight to commit, then
 * looks again, so an old password cannot slip a session past that change.
 */
export async function openSession(
  userId: string,
  request: Request,
  ip = clientIp(request),
  client?: Pick<PoolClient, 'query'>,
  verified?: string,
): Promise<{ token: string; expiresAt: Date }> {
  const db = client ?? (await appDb());
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3_600_000);
  const { rowCount } = await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent)
     SELECT $1::bytea, id, $3::timestamptz, $4::text, $5::text FROM users
      WHERE id = $2
        AND ($6::text IS NULL
             OR (password_hash = $6 AND disabled_at IS NULL))
        FOR SHARE`,
    [
      tokenHash(token),
      userId,
      expiresAt,
      ip,
      request.headers.get('user-agent')?.slice(0, 300) ?? null,
      verified ?? null,
    ],
  );
  if (!rowCount) throw new HttpError(401, 'Invalid credentials.');
  return { token, expiresAt };
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      // A cookie the client made up may not be valid percent-encoding: that
      // is a request without a session, not a server error.
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * The signed-in user, or null. Never throws for a missing or stale cookie.
 *
 * A request that carries `Authorization: Bearer` is an API token's, and only
 * that: its cookie, if any, is not looked at, and a token that is wrong, or is
 * used for anything but a read, is refused rather than treated as signed out.
 */
export async function currentPrincipal(
  request: Request,
): Promise<Principal | null> {
  const bearer = bearerToken(request);
  if (bearer !== null) {
    await ensureEnvUsers();
    return principalForToken(bearer, request);
  }
  const token = readCookie(request, sessionCookieName());
  if (!token) return null;
  // A restart that unset the password must end its sessions before the first
  // one is honoured, not at the first login attempt.
  await ensureEnvUsers();
  const db = await appDb();
  const { rows } = await db.query<{
    user_id: string;
    username: string;
    email: string | null;
    role: Principal['role'];
  }>(
    `SELECT users.id AS user_id, users.username, users.email, users.role
     FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = $1
       AND sessions.expires_at > now()
       AND users.disabled_at IS NULL`,
    [tokenHash(token)],
  );
  const row = rows[0];
  return row
    ? {
        userId: row.user_id,
        username: row.username,
        email: row.email,
        role: row.role,
      }
    : null;
}

export async function endSession(request: Request): Promise<void> {
  const token = readCookie(request, sessionCookieName());
  if (!token) return;
  const db = await appDb();
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [
    tokenHash(token),
  ]);
}

/** Whether the request's own session of this account still stands. */
export async function hasSession(
  client: Pick<PoolClient, 'query'>,
  userId: string,
  request: Request,
): Promise<boolean> {
  const token = readCookie(request, sessionCookieName());
  if (!token) return false;
  const { rows } = await client.query(
    `SELECT 1 FROM sessions
     WHERE token_hash = $1 AND user_id = $2 AND expires_at > now()`,
    [tokenHash(token), userId],
  );
  return rows.length > 0;
}

/**
 * Ends every session of an account, in the caller's transaction. True when the
 * request's own session, still live, was one of them.
 */
export async function endAllSessions(
  client: Pick<PoolClient, 'query'>,
  userId: string,
  request: Request,
): Promise<boolean> {
  const token = readCookie(request, sessionCookieName());
  const { rows } = await client.query<{ own: boolean | null }>(
    `DELETE FROM sessions WHERE user_id = $1
     RETURNING token_hash = $2 AND expires_at > now() AS own`,
    [userId, token ? tokenHash(token) : null],
  );
  return rows.some((row) => row.own);
}

export function sessionCookie(token: string, expiresAt: Date): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${sessionCookieName()}=${token}; Path=/; HttpOnly; SameSite=Strict; Expires=${expiresAt.toUTCString()}${secure}`;
}

export function clearedSessionCookie(): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${sessionCookieName()}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

/** Drops expired sessions, spent or expired links and old login attempts (failed ones after a day, successful ones after 90). Run by the scheduler. */
export async function pruneAuthState(): Promise<void> {
  const db = await appDb();
  await db.query(
    "DELETE FROM user_links WHERE expires_at < now() - interval '7 days' OR used_at < now() - interval '7 days'",
  );
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  // Failed attempts only matter for the throttle window; the successful ones
  // are the record of who signed in from where, so they are kept for 90 days.
  await db.query(
    `DELETE FROM login_attempts
      WHERE (NOT succeeded AND attempted_at < now() - interval '1 day')
         OR attempted_at < now() - interval '90 days'`,
  );
}
