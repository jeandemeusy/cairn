import {
  assertSameOrigin,
  audienceFor,
  noStore,
  route,
} from '@/lib/api/handler';
import { limitOpens } from '@/lib/api/rate-limit';
import { countOpen, requireDashboard } from '@/lib/viz/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

/**
 * Counts one opening of a dashboard its reader can see. Sent by the page
 * itself, at most once per browser and half hour. Only the day is kept.
 */
export const POST = route(async (request: Request, context: Context) => {
  assertSameOrigin(request);
  const { slug } = await context.params;
  const dashboard = await requireDashboard(slug, await audienceFor(request));
  limitOpens(request, dashboard.id);
  await countOpen(dashboard.id);
  return noStore(request, { ok: true });
});
