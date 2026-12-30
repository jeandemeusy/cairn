import 'server-only';

import { sourcesOffered } from '../viz/dashboard-data';
import { dashboardsShowing } from '../viz/store';
import { compile } from './compile';
import { dashboardIntervals } from './dashboard-schedule';
import { sourcesByFragment, type FragmentReader } from './fragment-sources';
import { listResolver } from './lists';
import { networks } from './networks';
import { fragmentResolver, listQueries } from './store';

type Reader = FragmentReader & {
  /** How often the dashboards showing the query want it fresh, per source. */
  intervals: Map<string, number>;
};

/**
 * The queries that read fragments and where they run: their own list of
 * sources, else what their dashboards offer. A query that does not compile is
 * left out, so it cannot narrow a fragment.
 */
export async function fragmentReaders(): Promise<Reader[]> {
  const configured = networks().map((entry) => entry.id);
  const queries = (
    await listQueries({ audience: 'editor', kind: 'query' })
  ).filter((query) => query.current);
  const readers: Reader[] = [];
  for (const query of queries) {
    const version = query.current;
    if (!version) continue;
    try {
      const compiled = await compile(
        version.sql,
        version.parameters,
        fragmentResolver(),
        listResolver(),
      );
      if (!compiled.fragments.length) continue;
      const dashboards = await dashboardsShowing(query.slug, 'editor');
      readers.push({
        fragments: compiled.fragments.map((fragment) => fragment.slug),
        sources: sourcesOffered(dashboards, configured, query.networks),
        intervals: dashboardIntervals(dashboards, configured, query.networks),
      });
    } catch {
      continue;
    }
  }
  return readers;
}

/** Which sources each fragment is stored on, from the queries that read it. */
export async function fragmentSources(): Promise<Map<string, string[]>> {
  return sourcesByFragment(await fragmentReaders());
}
