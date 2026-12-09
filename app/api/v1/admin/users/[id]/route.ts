import { readBody, noStore, requireAdmin, route } from '@/lib/api/handler';
import { updateAccount } from '@/lib/auth/accounts';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

/** Changes a role, or disables or re-enables an account. */
export const PATCH = route(async (request: Request, context: Context) => {
  const principal = await requireAdmin(request);
  const { id } = await context.params;
  const { role, disabled } = await readBody(request);
  return noStore(request, {
    account: await updateAccount(principal, id, { role, disabled }),
  });
});
