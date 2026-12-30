import 'server-only';

import { seesPrivate, type Audience } from '../auth/audience';
import { shorter } from '../query/interval';
import { networks } from '../query/networks';
import { runStates } from '../query/results';
import { allowedSources } from '../query/sources';
import { getQuery } from '../query/store';
import { readableChart, type Dashboard } from './store';

/**
 * Where each chart of a dashboard gets its data, for the Data view: the query
 * it reads, the data sources it may run on, when it was last refreshed and how
 * often it is. No SQL and no failure detail, ever: those stay with editors in
 * the query itself.
 *
 * A chart this audience may not read (a private or archived query, as
 * `readableChart` decides) is listed as `private` with its title only, as the
 * dashboard shows it.
 */

export type ChartProvenance =
  | {
      id: string;
      title: string;
      state: 'ok';
      query: {
        slug: string;
        title: string;
        /** Where its lineage opens, when this audience can see it there. */
        href: string | null;
      };
      sources: Array<{ id: string; label: string }>;
      lastRefresh: string | null;
      refreshSeconds: number | null;
    }
  | { id: string; title: string; state: 'private' };

export async function dashboardProvenance(
  dashboard: Dashboard,
  audience: Audience,
): Promise<ChartProvenance[]> {
  const charts = dashboard.widgets.filter((widget) => widget.visualization);
  const configured = networks();
  const ids = configured.map((network) => network.id);
  const slugs = [
    ...new Set(
      charts
        .filter((widget) => readableChart(widget.visualization!, audience))
        .map((widget) => widget.visualization!.query),
    ),
  ];
  const [records, states] = await Promise.all([
    Promise.all(slugs.map((slug) => getQuery(slug))),
    runStates(slugs, ids),
  ]);
  const byRecord = new Map(records.map((record) => [record?.slug, record]));
  const byState = new Map(states.map((state) => [state.query, state]));

  return charts.map((widget): ChartProvenance => {
    const chart = widget.visualization!;
    const record = byRecord.get(chart.query);
    if (!record || !readableChart(chart, audience)) {
      return { id: widget.id, title: chart.title, state: 'private' };
    }
    // The lineage lists a query to the public only when it is public, and
    // never an archived one.
    const listed =
      !record.archivedAt &&
      (record.visibility === 'public' || seesPrivate(audience));
    return {
      id: widget.id,
      title: chart.title,
      state: 'ok',
      query: {
        slug: record.slug,
        title: record.title,
        href: listed
          ? `/settings/lineage?focus=${encodeURIComponent(`query:${record.slug}`)}`
          : null,
      },
      sources: configured
        .filter((network) =>
          allowedSources(record.networks, ids).includes(network.id),
        )
        .map((network) => ({ id: network.id, label: network.label })),
      lastRefresh: byState.get(record.slug)?.finishedAt ?? null,
      refreshSeconds: shorter(record.refreshSeconds, dashboard.refreshSeconds),
    };
  });
}
