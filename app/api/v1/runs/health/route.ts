import { noStore, requireEditor, route } from '@/lib/api/handler';
import { networks } from '@/lib/query/networks';
import { sourcesOffered } from '@/lib/viz/dashboard-data';
import { locateResults } from '@/lib/query/results';
import { listQueries } from '@/lib/query/store';
import { dashboardsShowing } from '@/lib/viz/store';

export const GET = route(async (request: Request) => {
  await requireEditor(request);
  const configured = networks();
  const queries = await listQueries({ audience: 'editor', kind: 'query' });
  const health = await Promise.all(
    queries
      .filter((query) => query.current)
      .map(async (query) => {
        const affected = await dashboardsShowing(query.slug, 'editor');
        // Only where the query runs: its own list, else what its dashboards offer.
        const offered = sourcesOffered(
          affected,
          configured.map((entry) => entry.id),
          query.networks,
        );
        const sources = configured.filter((entry) =>
          offered.includes(entry.id),
        );
        const statuses = await Promise.all(
          sources.map(async (source) => {
            try {
              const located = await locateResults({
                query,
                targets: [source],
                supplied: {},
              });
              return located.networks[0];
            } catch (error) {
              return {
                id: source.id,
                status: 'unknown',
                stale: false,
                error: (error as Error).message,
              };
            }
          }),
        );
        return {
          slug: query.slug,
          title: query.title,
          networks: statuses,
          dashboards: affected.map(({ slug, title }) => ({ slug, title })),
        };
      }),
  );
  return noStore(request, { health });
});
