import { seesEverything } from '@/lib/auth/audience';
import { notFound } from '@/lib/api/errors';
import {
  noStore,
  audienceFor,
  readBody,
  requireEditor,
  route,
} from '@/lib/api/handler';
import {
  archiveVisualization,
  getVisualization,
  updateVisualization,
  readableChart,
} from '@/lib/viz/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

export const GET = route(async (request: Request, context: Context) => {
  const { id } = await context.params;
  const audience = await audienceFor(request);
  const editor = seesEverything(audience);
  const visualization = await getVisualization(id);
  if (!visualization || (!editor && !readableChart(visualization, audience))) {
    throw notFound('No such visualization');
  }
  return noStore(request, { visualization });
});

export const PATCH = route(async (request: Request, context: Context) => {
  await requireEditor(request);
  const { id } = await context.params;
  return noStore(request, {
    visualization: await updateVisualization(id, await readBody(request)),
  });
});

/** Archives it and removes it from every dashboard. */
export const DELETE = route(async (request: Request, context: Context) => {
  await requireEditor(request);
  const { id } = await context.params;
  await archiveVisualization(id);
  return noStore(request, { ok: true });
});
