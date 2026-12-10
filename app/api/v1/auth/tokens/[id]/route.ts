import { noStore, requireSession, route } from '@/lib/api/handler';
import { revokeApiToken } from '@/lib/auth/api-tokens';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

/** Ends one of the caller's tokens, from the next request on. */
export const DELETE = route(async (request: Request, context: Context) => {
  const owner = await requireSession(request);
  const { id } = await context.params;
  await revokeApiToken(owner, id);
  return noStore(request, { revoked: true });
});
