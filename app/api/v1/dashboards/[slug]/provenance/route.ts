import { limitReader } from '@/lib/api/rate-limit';
import { audienceFor, readCache, route } from '@/lib/api/handler';
import { json } from '@/lib/http';
import { dashboardProvenance } from '@/lib/viz/provenance';
import { requireDashboard } from '@/lib/viz/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

/**
 * Where each chart of a dashboard gets its data: the query, its data sources,
 * its last refresh and its schedule. Open to whoever may read the dashboard,
 * and shows each of them only what they may read: a chart on a private query
 * is listed without one, and no SQL or failure detail is ever sent.
 */
export const GET = route(async (request: Request, context: Context) => {
  const { slug } = await context.params;
  const audience = await audienceFor(request);
  if (audience === 'public') limitReader(request);
  const dashboard = await requireDashboard(slug, audience);
  return json(
    request,
    { charts: await dashboardProvenance(dashboard, audience) },
    { headers: readCache(audience, dashboard.visibility === 'private') },
  );
});
