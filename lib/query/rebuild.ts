import 'server-only';

import { badRequest, notFound } from '../api/errors';
import { appDb } from '../db/app';
import {
  network as networkById,
  networks as configuredSources,
} from './networks';
import { sourcesOffered } from '../viz/dashboard-data';
import { dashboardsShowing } from '../viz/store';
import {
  ON_A_DASHBOARD_SCHEDULE,
  onScheduledDashboards,
} from './dashboard-schedule';
import { fragmentSources } from './fragment-readers';
import { storedOn } from './fragment-sources';
import { refreshFragment } from './fragments';
import { materialize } from './results';
import { getQuery } from './store';

/**
 * What is stored for the scheduled queries and fragments, and a rebuild in
 * full on demand: for when the data source changed under rows that an
 * incremental refresh, or the schedule, would not repair.
 */

export type StoredEntry = {
  /** The stored result's id: what a rebuild is asked for by. */
  id: string;
  slug: string;
  title: string;
  kind: 'query' | 'fragment';
  network: string;
  /** Parameter values the result was stored for; empty for a fragment. */
  parameters: Record<string, unknown>;
  status: 'ready' | 'pending' | 'failed';
  rowCount: number | null;
  /** When the stored rows were last written, by a full or incremental refresh. */
  builtAt: string | null;
  refresh: 'full' | 'incremental' | null;
  lastError: string | null;
};

/**
 * A full build writes `built_at` and `finished_at` in the same statement; an
 * incremental refresh moves only `finished_at`. A stored query is always
 * computed in full.
 */
function refreshMode(row: {
  kind: 'query' | 'fragment';
  built_at: Date | null;
  finished_at: Date | null;
}): 'full' | 'incremental' | null {
  if (!row.finished_at) return null;
  if (row.kind === 'query' || !row.built_at) return 'full';
  return row.finished_at.getTime() > row.built_at.getTime()
    ? 'incremental'
    : 'full';
}

/**
 * The rows on a source their query or fragment still runs on. A result left on
 * one it no longer does (its dashboards stopped offering it, or an editor
 * limited it) is not part of what is stored.
 */
export async function offeredHere<
  Row extends {
    slug: string;
    kind: 'query' | 'fragment';
    network: string;
    networks: string[] | null;
  },
>(rows: Row[]): Promise<Row[]> {
  const configured = configuredSources().map((entry) => entry.id);
  const offered = new Map<string, string[]>();
  const readOn = rows.some((row) => row.kind === 'fragment')
    ? await fragmentSources()
    : new Map<string, string[]>();
  const kept: Row[] = [];
  for (const row of rows) {
    if (row.kind === 'fragment' && !storedOn(readOn, row.slug, row.network))
      continue;
    if (row.kind === 'query') {
      let sources = offered.get(row.slug);
      if (!sources) {
        sources = sourcesOffered(
          await dashboardsShowing(row.slug, 'editor'),
          configured,
          row.networks,
        );
        offered.set(row.slug, sources);
      }
      if (!sources.includes(row.network)) continue;
    }
    kept.push(row);
  }
  return kept;
}

/** Every stored result of a scheduled query or fragment's current version. */
export async function listStored(): Promise<StoredEntry[]> {
  const db = await appDb();
  const { rows } = await db.query<{
    id: string;
    slug: string;
    title: string;
    kind: 'query' | 'fragment';
    network: string;
    parameters: Record<string, unknown>;
    networks: string[] | null;
    table_name: string | null;
    row_count: string | null;
    built_at: Date | null;
    finished_at: Date | null;
    attempt_status: string | null;
    attempt_error: string | null;
  }>(
    `SELECT r.id, q.slug, q.title, q.kind, r.network, r.parameters, q.networks,
            r.table_name, r.row_count, r.built_at, r.finished_at,
            r.attempt_status, r.attempt_error
     FROM query_results r
     JOIN queries q ON q.current_version_id = r.query_version_id
     WHERE (q.refresh_seconds IS NOT NULL OR ${ON_A_DASHBOARD_SCHEDULE})
       AND q.archived_at IS NULL
     ORDER BY q.kind DESC, q.slug, r.network`,
  );
  return (await offeredHere(rows)).map((row) => ({
    id: row.id,
    slug: row.slug,
    title: row.title,
    kind: row.kind,
    network: row.network,
    parameters: row.parameters,
    status: row.table_name
      ? 'ready'
      : row.attempt_status === 'failed'
        ? 'failed'
        : 'pending',
    rowCount: row.row_count === null ? null : Number(row.row_count),
    builtAt: (row.built_at ?? row.finished_at)?.toISOString() ?? null,
    refresh: refreshMode(row),
    lastError: row.attempt_status === 'failed' ? row.attempt_error : null,
  }));
}

/**
 * Rebuilds one stored result from the data source in full. A fragment ignores
 * its watermark; the rows serve until the new table replaces them, and a
 * failure leaves them serving. 409 when a run already holds it.
 */
export async function rebuildStored(
  id: string,
  startedBy?: string,
): Promise<{ rowCount: number; durationMs: number }> {
  const db = await appDb();
  const { rows } = await db.query<{
    slug: string;
    network: string;
    parameters: Record<string, unknown>;
    current: boolean;
  }>(
    `SELECT q.slug, r.network, r.parameters,
            q.current_version_id = r.query_version_id AS current
     FROM query_results r
     JOIN query_versions v ON v.id = r.query_version_id
     JOIN queries q ON q.id = v.query_id
     WHERE r.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw notFound('No such stored result');
  const query = await getQuery(row.slug);
  if (!query || query.archivedAt || !query.current || !row.current) {
    throw badRequest('Only the current version of a query can be rebuilt');
  }
  if (
    query.refreshSeconds === null &&
    !(await onScheduledDashboards()).has(row.slug)
  ) {
    throw badRequest('Only a scheduled query or fragment is stored');
  }
  const network = networkById(row.network);
  if (query.kind === 'fragment') {
    const run = await refreshFragment({
      query,
      network,
      trigger: 'editor',
      startedBy,
      full: true,
    });
    return { rowCount: run.rowCount, durationMs: run.durationMs };
  }
  const run = await materialize({
    query,
    network,
    supplied: row.parameters,
    trigger: 'editor',
    startedBy,
  });
  return { rowCount: run.rowCount, durationMs: run.durationMs };
}
