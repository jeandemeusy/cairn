import 'server-only';

import { appDb } from '../db/app';
import { ON_A_DASHBOARD_SCHEDULE } from './dashboard-schedule';
import { offeredHere } from './rebuild';

/** A scheduled query or stored fragment that keeps failing on a data source. */
export type Failing = {
  slug: string;
  title: string;
  kind: 'query' | 'fragment';
  network: string;
  /** Why its last run failed. */
  error: string | null;
};

/**
 * What failed twice in a row on its current version. A single failure can be a
 * restart or a source that was away for a moment, and the next run repairs it.
 *
 * At least one of the two is the schedule's: a run an editor starts by hand can
 * have parameter values of its own, and they are there to see it fail.
 */
export async function listFailing(): Promise<Failing[]> {
  const db = await appDb();
  const { rows } = await db.query<Failing & { networks: string[] | null }>(
    `SELECT q.slug, q.title, q.kind, q.networks, r.network, last.error
     FROM query_results r
     JOIN queries q ON q.current_version_id = r.query_version_id
     CROSS JOIN LATERAL (
       SELECT count(*) FILTER (WHERE status = 'failed') AS failures,
              bool_or(trigger = 'schedule') AS scheduled,
              (array_agg(error ORDER BY started_at DESC))[1] AS error
       FROM (
         SELECT h.status, h.trigger, h.error, h.started_at
         FROM query_run_history h
         WHERE h.result_id = r.id AND h.status <> 'running'
         ORDER BY h.started_at DESC
         LIMIT 2
       ) AS run
     ) AS last
     WHERE (q.refresh_seconds IS NOT NULL OR ${ON_A_DASHBOARD_SCHEDULE})
       AND q.archived_at IS NULL
       AND last.failures = 2 AND last.scheduled
     ORDER BY q.slug, r.network`,
  );
  return (await offeredHere(rows)).map(
    ({ slug, title, kind, network, error }) => ({
      slug,
      title,
      kind,
      network,
      error,
    }),
  );
}
