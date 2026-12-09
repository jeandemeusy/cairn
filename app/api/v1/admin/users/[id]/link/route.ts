import { noStore, requireAdmin, route } from '@/lib/api/handler';
import { issueLink } from '@/lib/auth/accounts';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

/**
 * A fresh single-use link for an account: an invitation until it has a
 * password, a reset after. The earlier link stops working.
 */
export const POST = route(async (request: Request, context: Context) => {
  const principal = await requireAdmin(request);
  const { id } = await context.params;
  return noStore(request, { link: await issueLink(principal, id) }, 201);
});
