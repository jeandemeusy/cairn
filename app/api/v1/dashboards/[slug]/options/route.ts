import { limitReader } from '@/lib/api/rate-limit';
import { badRequest, notFound } from '@/lib/api/errors';
import { audienceFor, route, varsFromSearch } from '@/lib/api/handler';
import { json } from '@/lib/http';
import { dashboardTargets, resolveVariables } from '@/lib/viz/dashboard-data';
import { requireDashboard } from '@/lib/viz/store';
import { variableOptions } from '@/lib/viz/variable-options';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

/**
 * The choices of a dashboard variable that takes them from a query's stored
 * result. Never runs the query.
 *
 *   ?name=<variable>      which variable
 *   ?v.network=jura       the variables, as for the dashboard's data
 */
export const GET = route(async (request: Request, context: Context) => {
  const { slug } = await context.params;
  const audience = await audienceFor(request);
  if (audience === 'public') limitReader(request);
  const dashboard = await requireDashboard(slug, audience);
  const url = new URL(request.url);
  const name = url.searchParams.get('name');
  if (!name) throw badRequest('name is required');
  const variable = dashboard.variables.find((entry) => entry.name === name);
  if (!variable?.source)
    throw notFound(`Variable "${name}" takes no options from a query`);
  const vars = resolveVariables(dashboard.variables, varsFromSearch(url));
  const result = await variableOptions(
    variable.source,
    dashboardTargets(dashboard.variables, vars),
    audience,
  );
  return json(request, result, {
    headers: {
      'cache-control':
        dashboard.visibility === 'private'
          ? 'no-store'
          : 'public, max-age=15, stale-while-revalidate=60',
    },
  });
});
