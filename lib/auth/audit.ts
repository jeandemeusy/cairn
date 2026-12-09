import 'server-only';

import type { PoolClient } from 'pg';

import { appDb } from '../db/app';

/** What the log remembers about who did it: an account, or no one signed in. */
export type Actor = { userId: string | null; name: string };

/**
 * Writes one entry. Takes the caller's client so the entry commits with the
 * change it describes, or not at all.
 */
export async function recordAudit(
  client: Pick<PoolClient, 'query'>,
  actor: Actor,
  action: string,
  target: string | null,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (actor_id, actor, action, target, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [actor.userId, actor.name, action, target, JSON.stringify(detail)],
  );
}

export type AuditEntry = {
  id: string;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  detail: Record<string, unknown>;
};

export async function listAudit(limit = 200): Promise<AuditEntry[]> {
  const db = await appDb();
  const { rows } = await db.query<{
    id: string;
    at: Date;
    actor: string;
    action: string;
    target: string | null;
    detail: Record<string, unknown>;
  }>(
    `SELECT id::text, at, actor, action, target, detail
     FROM audit_log ORDER BY id DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 500)],
  );
  return rows.map((row) => ({ ...row, at: row.at.toISOString() }));
}
