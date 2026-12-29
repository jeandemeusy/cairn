import { noStore, requireEditor, route } from '@/lib/api/handler';
import { listFailing } from '@/lib/query/failing';

export const dynamic = 'force-dynamic';

/**
 * Scheduled queries and stored fragments whose last two runs failed, per data
 * source: what the sidebar counts. Editors only.
 */
export const GET = route(async (request: Request) => {
  await requireEditor(request);
  return noStore(request, { failing: await listFailing() });
});
