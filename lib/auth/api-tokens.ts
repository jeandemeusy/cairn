import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

import type { PoolClient } from 'pg';

import { badRequest, HttpError, notFound } from '../api/errors';
import { appDb, transaction } from '../db/app';
import { recordAudit } from './audit';
import { hasSession, type Principal } from './session';

/**
 * Read-only API tokens: a secret an account makes for its own scripts and tools.
 *
 * Sent as `Authorization: Bearer cairn_t_…`, a token acts as its owner for
 * reading and for nothing else: lib/auth/session.ts refuses it on every method
 * but GET and HEAD, and the administrator and token routes refuse it outright.
 * The account is read on every request, so a disabled account, a changed role,
 * an expired token and a revoked one all stop at once.
 */

const PREFIX = 'cairn_t_';
/** 32 random bytes, base64url: 43 characters. */
const SHAPE = /^cairn_t_[A-Za-z0-9_-]{43}$/;
/** Longest a token may live, so none is forgotten for good. */
const MAX_DAYS = 3650;
/** Active tokens one account may hold. */
const MAX_ACTIVE = 25;
/** A token's `last_used_at` is refreshed at most this often. */
const TOUCH_MINUTES = 5;

export type ApiToken = {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string | null;
  /** Past its end date, as of when it was read. */
  expired: boolean;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest();

type Row = {
  id: string;
  label: string;
  created_at: Date;
  expires_at: Date | null;
  expired: boolean;
  revoked_at: Date | null;
  last_used_at: Date | null;
};

const iso = (value: Date | null) => (value ? value.toISOString() : null);

const shape = (row: Row): ApiToken => ({
  id: row.id,
  label: row.label,
  createdAt: row.created_at.toISOString(),
  expiresAt: iso(row.expires_at),
  expired: row.expired,
  revokedAt: iso(row.revoked_at),
  lastUsedAt: iso(row.last_used_at),
});

const COLUMNS = `id, label, created_at, expires_at,
  (expires_at IS NOT NULL AND expires_at <= now()) AS expired,
  revoked_at, last_used_at`;

/**
 * Makes a token for the caller, whose session is `request`'s. The secret is
 * returned here and never again.
 */
export async function createApiToken(
  owner: Principal,
  input: { label?: unknown; expiresInDays?: unknown },
  request: Request,
): Promise<{ token: string; apiToken: ApiToken }> {
  const label = input.label === undefined || input.label === null ? '' : input.label;
  if (typeof label !== 'string' || label.length > 120) {
    throw badRequest('label must be text of at most 120 characters');
  }
  let expiresAt: Date | null = null;
  if (input.expiresInDays !== undefined && input.expiresInDays !== null) {
    const days = input.expiresInDays;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
      throw badRequest(`expiresInDays must be a whole number of days, 1 to ${MAX_DAYS}`);
    }
    expiresAt = new Date(Date.now() + days * 86_400_000);
  }
  const token = PREFIX + randomBytes(32).toString('base64url');
  const apiToken = await transaction(async (client) => {
    // Serialised per account, so two requests cannot both pass the limit.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`api-tokens:${owner.userId}`]);
    // Waits for a password change or a disable in flight, then looks again, in
    // a statement of its own, for the session it would have ended: a token made
    // after its revocation would outlive it.
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR SHARE', [owner.userId]);
    if (!(await hasSession(client, owner.userId, request))) {
      throw new HttpError(401, 'Sign in first.');
    }
    const { rows: held } = await client.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM api_tokens
        WHERE user_id = $1 AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > now())`,
      [owner.userId],
    );
    if (Number(held[0]?.n ?? 0) >= MAX_ACTIVE) {
      throw badRequest(`An account may hold ${MAX_ACTIVE} active tokens. Revoke one first.`);
    }
    const { rows } = await client.query<Row>(
      `INSERT INTO api_tokens (user_id, token_hash, label, expires_at)
       VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
      [owner.userId, hashToken(token), label.trim(), expiresAt],
    );
    await recordAudit(client, { userId: owner.userId, name: owner.username }, 'token.create', rows[0].id, {
      label: label.trim(),
      expiresAt: expiresAt?.toISOString() ?? null,
    });
    return shape(rows[0]);
  });
  return { token, apiToken };
}

/** The caller's own tokens, newest first. Never the secrets. */
export async function listApiTokens(owner: Principal): Promise<ApiToken[]> {
  const db = await appDb();
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM api_tokens WHERE user_id = $1 ORDER BY created_at DESC`,
    [owner.userId],
  );
  return rows.map(shape);
}

/** Ends one of the caller's tokens. Anyone else's is not found. */
export async function revokeApiToken(owner: Principal, id: string): Promise<void> {
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE api_tokens SET revoked_at = now()
        WHERE id::text = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [id, owner.userId],
    );
    if (!rowCount) throw notFound('No such token');
    await recordAudit(client, { userId: owner.userId, name: owner.username }, 'token.revoke', id);
  });
}

/**
 * Ends every token an account holds, in the caller's transaction. For what
 * takes an account back: a new password, or disabling it.
 */
export async function revokeTokens(
  client: Pick<PoolClient, 'query'>,
  userId: string,
): Promise<void> {
  await client.query(
    'UPDATE api_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
    [userId],
  );
}

/**
 * The Cairn token in a request's `Authorization: Bearer`, or null. Only a value
 * that says it is one is claimed: a bearer meant for something else, such as an
 * authenticating proxy's, is left alone and the cookie is read as usual.
 */
export function bearerToken(request: Request): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get('authorization') ?? '');
  return match && match[1].startsWith(PREFIX) ? match[1] : null;
}

/**
 * The account a token acts as, for a request that may only read.
 *
 * Every way a token can be wrong, unknown, revoked, expired or its account
 * disabled, answers the same 401. Anything but a read is refused before the
 * token is even looked at.
 */
export async function principalForToken(
  token: string,
  request: Request,
): Promise<Principal> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new HttpError(403, 'API tokens are read-only.');
  }
  const invalid = () => new HttpError(401, 'Invalid API token.');
  if (!SHAPE.test(token)) throw invalid();
  const db = await appDb();
  const { rows } = await db.query<{
    id: string;
    user_id: string;
    username: string;
    email: string | null;
    role: Principal['role'];
    stale: boolean;
  }>(
    `SELECT t.id, u.id AS user_id, u.username, u.email, u.role,
            (t.last_used_at IS NULL
             OR t.last_used_at < now() - make_interval(mins => $2)) AS stale
       FROM api_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1
        AND t.revoked_at IS NULL
        AND (t.expires_at IS NULL OR t.expires_at > now())
        AND u.disabled_at IS NULL`,
    [hashToken(token), TOUCH_MINUTES],
  );
  const row = rows[0];
  if (!row) throw invalid();
  if (row.stale) {
    await db
      .query('UPDATE api_tokens SET last_used_at = now() WHERE id = $1', [row.id])
      .catch(() => undefined);
  }
  return {
    userId: row.user_id,
    username: row.username,
    email: row.email,
    role: row.role,
    viaToken: true,
  };
}
