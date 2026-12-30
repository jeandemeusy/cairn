import 'server-only';

import { appDb } from '../db/app';
import { sourcesOffered } from '../viz/dashboard-data';
import type { Variable } from '../viz/dashboard-types';
import { shorter } from './interval';

/**
 * What a dashboard's own schedule adds to those of the queries it shows.
 *
 * Every query on it is refreshed at least that often, and so is every stored
 * fragment those read, on the sources the dashboard offers. A query keeps its
 * own schedule: the shorter interval wins.
 */

/** The condition, on `q`, of a query a schedule runs: its own or a dashboard's. */
export const ON_A_DASHBOARD_SCHEDULE = `EXISTS (
  SELECT 1 FROM visualizations sv
  JOIN dashboard_widgets sw ON sw.visualization_id = sv.id
  JOIN dashboards sd ON sd.id = sw.dashboard_id
  WHERE sv.query_id = q.id AND sv.archived_at IS NULL
    AND sd.archived_at IS NULL AND sd.refresh_seconds IS NOT NULL)`;

/** The queries that are on a dashboard with a schedule. */
export async function onScheduledDashboards(): Promise<Set<string>> {
  const db = await appDb();
  const { rows } = await db.query<{ slug: string }>(
    `SELECT q.slug FROM queries q
     WHERE q.archived_at IS NULL AND ${ON_A_DASHBOARD_SCHEDULE}`,
  );
  return new Set(rows.map((row) => row.slug));
}

/** How often the dashboards showing a query want it refreshed, per source. */
export function dashboardIntervals(
  dashboards: Array<{ variables: Variable[]; refreshSeconds: number | null }>,
  configured: string[],
  restriction?: string[] | null,
): Map<string, number> {
  const intervals = new Map<string, number>();
  for (const dashboard of dashboards) {
    if (dashboard.refreshSeconds === null) continue;
    for (const source of sourcesOffered([dashboard], configured, restriction)) {
      const known = intervals.get(source) ?? null;
      intervals.set(source, shorter(known, dashboard.refreshSeconds)!);
    }
  }
  return intervals;
}
