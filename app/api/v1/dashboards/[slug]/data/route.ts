import {
  audienceForRead,
  readCache,
  route,
  varsFromSearch,
} from '@/lib/api/handler';
import { json } from '@/lib/http';
import { dashboardData } from '@/lib/viz/dashboard-data';
import { requireDashboard } from '@/lib/viz/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

/**
 * Every widget's data for a dashboard, from stored results only.
 * Variables come as `?v.range=7d&v.network=jura&v.client=0x…`; repeated
 * `widget=<id>` reads only those widgets.
 */
export const GET = route(async (request: Request, context: Context) => {
  const { slug } = await context.params;
  const audience = await audienceForRead(request);
  const dashboard = await requireDashboard(slug, audience);
  const url = new URL(request.url);
  const widgets = url.searchParams.getAll('widget');
  const data = await dashboardData(
    dashboard,
    varsFromSearch(url),
    audience,
    widgets.length ? { widgets } : undefined,
  );
  return json(request, data, {
    headers: readCache(audience, dashboard.visibility === 'private'),
  });
});
