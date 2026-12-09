import { readBody, noStore, requireAdmin, route } from '@/lib/api/handler';
import { badRequest } from '@/lib/api/errors';
import { inviteAccounts, listAccounts } from '@/lib/auth/accounts';

export const dynamic = 'force-dynamic';

/** Every account, for the administrator who manages them. */
export const GET = route(async (request: Request) => {
  await requireAdmin(request);
  return noStore(request, { accounts: await listAccounts() });
});

/**
 * Adds accounts: `{ "users": [{ "email": "…", "role": "viewer" }] }`. Each
 * answers for itself, with the link its owner opens to choose a password.
 */
export const POST = route(async (request: Request) => {
  const principal = await requireAdmin(request);
  const { users } = await readBody(request);
  if (!Array.isArray(users)) throw badRequest('users must be a list');
  const entries = users.map((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      throw badRequest('Each user needs an email and a role');
    }
    return entry as { email: unknown; role: unknown };
  });
  return noStore(
    request,
    { results: await inviteAccounts(principal, entries) },
    201,
  );
});
