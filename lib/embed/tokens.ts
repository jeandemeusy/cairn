import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

import { badRequest, notFound } from '../api/errors';
import { recordAudit, type Actor } from '../auth/audit';
import { appDb, transaction } from '../db/app';
import { isAcceptedRangeValue } from '../viz/range';
import {
  MAX_VALUES,
  MAX_VARIABLE_LENGTH,
  splitValues,
} from '../viz/variable-value';

/**
 * Embed tokens: a secret in a link that shows one chart of one dashboard.
 *
 * What a token proves is only "whoever has this link may see this chart as a
 * signed-in viewer would", exactly like an unlisted link. It opens no other
 * chart, no other page, no API route and no account. A token that is unknown,
 * revoked, expired, for a chart no longer on its dashboard or for an archived
 * dashboard all resolve to nothing, and cannot be told apart.
 */

const PREFIX = 'cairn_e_';
/** 32 random bytes, base64url: 43 characters. */
const SHAPE = /^cairn_e_[A-Za-z0-9_-]{43}$/;
/** Longest a token may live, so none is forgotten for good. */
const MAX_DAYS = 3650;
/** A token's `last_used_at` is refreshed at most this often. */
const TOUCH_MINUTES = 5;

export type EmbedToken = {
  id: string;
  label: string;
  /** The chart's id and title, as it stands now. */
  visualization: string;
  title: string;
  createdAt: string;
  createdBy: string | null;
  expiresAt: string | null;
  /** Past its end date, as of when it was read. */
  expired: boolean;
  revokedAt: string | null;
  lastUsedAt: string | null;
  /** The dashboard filters the link was made with, by variable name. */
  filters: Record<string, string>;
};

/** Most filters a link may carry, and the longest value, as a text variable allows. */
const MAX_FILTERS = 20;

export const hashToken = (token: string) =>
  createHash('sha256').update(token).digest();

type Row = {
  id: string;
  label: string;
  visualization_id: string;
  title: string;
  created_at: Date;
  created_by: string | null;
  expires_at: Date | null;
  expired: boolean;
  revoked_at: Date | null;
  last_used_at: Date | null;
  filters: Record<string, string>;
};

const iso = (value: Date | null) => (value ? value.toISOString() : null);

const shape = (row: Row): EmbedToken => ({
  id: row.id,
  label: row.label,
  visualization: row.visualization_id,
  title: row.title,
  createdAt: row.created_at.toISOString(),
  createdBy: row.created_by,
  expiresAt: iso(row.expires_at),
  expired: row.expired,
  revokedAt: iso(row.revoked_at),
  lastUsedAt: iso(row.last_used_at),
  filters: row.filters,
});

const COLUMNS = `t.id, t.label, t.visualization_id, v.title, t.created_at,
  u.username AS created_by, t.expires_at,
  (t.expires_at IS NOT NULL AND t.expires_at <= now()) AS expired,
  t.revoked_at, t.last_used_at, t.filters`;

/**
 * Makes a token for a chart that is on a dashboard. The secret is returned
 * here and never again: only its hash is kept.
 */
export async function createEmbedToken(
  actor: Actor,
  input: {
    dashboard: string;
    visualization: unknown;
    label?: unknown;
    expiresInDays?: unknown;
    filters?: unknown;
  },
): Promise<{ token: string; embed: EmbedToken }> {
  if (typeof input.visualization !== 'string' || !input.visualization) {
    throw badRequest('visualization must be a chart id');
  }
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
  const filters = readFilters(input.filters);
  const token = PREFIX + randomBytes(32).toString('base64url');
  const embed = await transaction(async (client) => {
    const { rows: shown } = await client.query<{
      id: string;
      variables: Array<{
        name: string;
        type: string;
        options?: string[];
        multiple?: boolean;
      }>;
    }>(
      `SELECT d.id, d.variables FROM dashboards d
        WHERE d.slug = $1 AND d.archived_at IS NULL
          AND EXISTS (SELECT 1 FROM dashboard_widgets w
                       WHERE w.dashboard_id = d.id AND w.kind = 'visualization'
                         AND w.visualization_id::text = $2)`,
      [input.dashboard, input.visualization],
    );
    if (!shown.length) {
      throw notFound(`Dashboard "${input.dashboard}" has no such chart`);
    }
    const known = new Map(shown[0].variables.map((variable) => [variable.name, variable]));
    for (const [name, value] of Object.entries(filters)) {
      const variable = known.get(name);
      if (!variable) {
        throw badRequest(`"${name}" is not a filter of this dashboard`);
      }
      // A value the dashboard would refuse (outside the options, or a future
      // or nonexistent day) would make the link show nothing.
      const given = variable.multiple ? splitValues(value) : [value];
      if (!given.every((entry) => isAcceptedRangeValue(variable, entry))) {
        throw badRequest(`filter "${name}" is not an accepted value: ${value}`);
      }
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO embed_tokens
         (token_hash, dashboard_id, visualization_id, label, created_by, expires_at, filters)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        hashToken(token),
        shown[0].id,
        input.visualization,
        label,
        actor.userId,
        expiresAt,
        JSON.stringify(filters),
      ],
    );
    await recordAudit(client, actor, 'embed.create', input.dashboard, {
      chart: input.visualization,
      label,
      expiresAt: expiresAt?.toISOString() ?? null,
      filters,
    });
    const { rows: made } = await client.query<Row>(
      `SELECT ${COLUMNS} FROM embed_tokens t
         JOIN visualizations v ON v.id = t.visualization_id
         LEFT JOIN users u ON u.id = t.created_by
        WHERE t.id = $1`,
      [rows[0].id],
    );
    return shape(made[0]);
  });
  return { token, embed };
}

/** `{ name: value }` with text values only, or a 400. */
function readFilters(raw: unknown): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw badRequest('filters must be an object of filter names and values');
  }
  const entries = Object.entries(raw);
  if (entries.length > MAX_FILTERS) {
    throw badRequest(`filters may hold at most ${MAX_FILTERS} values`);
  }
  const out: Record<string, string> = {};
  for (const [name, value] of entries) {
    // Of a list with commas, each value may be that long.
    const parts = typeof value === 'string' ? value.split(',') : [];
    if (
      typeof value !== 'string' ||
      parts.length > MAX_VALUES ||
      parts.some((part) => part.length > MAX_VARIABLE_LENGTH)
    ) {
      throw badRequest(
        `filter "${name}" must be text of at most ${MAX_VARIABLE_LENGTH} characters`,
      );
    }
    // An empty value is no filter: it would fall back to the default anyway.
    if (value) out[name] = value;
  }
  return out;
}

/** The tokens of a dashboard, newest first. Never the secrets. */
export async function listEmbedTokens(dashboard: string): Promise<EmbedToken[]> {
  const db = await appDb();
  const { rows } = await db.query<Row>(
    `SELECT ${COLUMNS} FROM embed_tokens t
       JOIN dashboards d ON d.id = t.dashboard_id
       JOIN visualizations v ON v.id = t.visualization_id
       LEFT JOIN users u ON u.id = t.created_by
      WHERE d.slug = $1
      ORDER BY t.created_at DESC`,
    [dashboard],
  );
  return rows.map(shape);
}

/** Ends a token. It stops working on the very next request. */
export async function revokeEmbedToken(
  actor: Actor,
  dashboard: string,
  id: string,
): Promise<void> {
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE embed_tokens t SET revoked_at = now()
         FROM dashboards d
        WHERE t.id::text = $2 AND d.id = t.dashboard_id AND d.slug = $1
          AND t.revoked_at IS NULL`,
      [dashboard, id],
    );
    if (!rowCount) throw notFound('No such embed token');
    await recordAudit(client, actor, 'embed.revoke', dashboard, { token: id });
  });
}

export type ResolvedEmbed = {
  id: string;
  dashboard: string;
  visualization: string;
  filters: Record<string, string>;
};

/** What a link's token opens, or null. The only way a token is ever read. */
export async function resolveEmbedToken(
  token: string,
): Promise<ResolvedEmbed | null> {
  if (!SHAPE.test(token)) return null;
  const db = await appDb();
  const { rows } = await db.query<{
    id: string;
    slug: string;
    visualization_id: string;
    filters: Record<string, string>;
  }>(
    `SELECT t.id, d.slug, t.visualization_id, t.filters
       FROM embed_tokens t
       JOIN dashboards d ON d.id = t.dashboard_id
      WHERE t.token_hash = $1
        AND t.revoked_at IS NULL
        AND (t.expires_at IS NULL OR t.expires_at > now())
        AND d.archived_at IS NULL`,
    [hashToken(token)],
  );
  if (!rows.length) return null;
  const [row] = rows;
  // Not on every view: a busy embed would write on every page load.
  await db
    .query(
      `UPDATE embed_tokens SET last_used_at = now()
        WHERE id = $1
          AND (last_used_at IS NULL
               OR last_used_at < now() - make_interval(mins => $2))`,
      [row.id, TOUCH_MINUTES],
    )
    .catch(() => undefined);
  return {
    id: row.id,
    dashboard: row.slug,
    visualization: row.visualization_id,
    filters: row.filters,
  };
}
