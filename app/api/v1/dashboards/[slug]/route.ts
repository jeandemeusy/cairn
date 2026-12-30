import { seesEverything } from '@/lib/auth/audience';
import {
  noStore,
  audienceFor,
  readBody,
  requireEditor,
  route,
} from '@/lib/api/handler';
import { nudgeScheduler } from '@/lib/query/scheduler';
import {
  archiveDashboard,
  forReader,
  requireDashboard,
  updateDashboard,
} from '@/lib/viz/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

export const GET = route(async (request: Request, context: Context) => {
  const { slug } = await context.params;
  const audience = await audienceFor(request);
  const editor = seesEverything(audience);
  const dashboard = await requireDashboard(slug, audience);
  return noStore(request, {
    dashboard: editor ? dashboard : forReader(dashboard, audience),
  });
});

/** Title, description, visibility, variables, tabs and schedule. Widgets go through /widgets. */
export const PATCH = route(async (request: Request, context: Context) => {
  const principal = await requireEditor(request);
  const { slug } = await context.params;
  const dashboard = await updateDashboard(
    slug,
    await readBody(request),
    principal,
  );
  nudgeScheduler();
  return noStore(request, { dashboard });
});

export const DELETE = route(async (request: Request, context: Context) => {
  await requireEditor(request);
  const { slug } = await context.params;
  await archiveDashboard(slug);
  return noStore(request, { ok: true });
});
