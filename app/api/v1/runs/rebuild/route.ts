import { badRequest } from '@/lib/api/errors';
import { noStore, readBody, requireEditor, route } from '@/lib/api/handler';
import { rebuildStored } from '@/lib/query/rebuild';

export const dynamic = 'force-dynamic';

/**
 * Rebuilds a stored result in full from the data source: `{ "id": "…" }`, an
 * id from /api/v1/runs/stored. A fragment's watermark is ignored. The old rows
 * keep serving until the new ones are ready, and when they fail. 409 while a
 * run already holds that result.
 */
export const POST = route(async (request: Request) => {
  const principal = await requireEditor(request);
  const body = await readBody(request);
  if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)) {
    throw badRequest('id must be a stored result id');
  }
  return noStore(request, await rebuildStored(body.id, principal.username));
});
