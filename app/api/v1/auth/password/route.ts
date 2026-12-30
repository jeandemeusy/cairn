import { badRequest } from '@/lib/api/errors';
import {
  noStore,
  readBody,
  requireSession,
  route,
} from '@/lib/api/handler';
import { limitPasswordChange } from '@/lib/api/rate-limit';
import { changePassword, passwordSource } from '@/lib/auth/accounts';
import { sessionCookie } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

/** Whether the caller can change their password here. */
export const GET = route(async (request: Request) => {
  const owner = await requireSession(request);
  return noStore(request, await passwordSource(owner));
});

/**
 * Changes the caller's own password: `{currentPassword, newPassword}`. By
 * session only; the answer carries the session that replaces the caller's.
 */
export const POST = route(async (request: Request) => {
  const owner = await requireSession(request);
  limitPasswordChange(owner.userId);
  const body = await readBody(request);
  const { currentPassword, newPassword } = body;
  if (typeof currentPassword !== 'string' || !currentPassword) {
    throw badRequest('currentPassword is required');
  }
  if (typeof newPassword !== 'string') {
    throw badRequest('newPassword is required');
  }
  const session = await changePassword(
    owner,
    currentPassword,
    newPassword,
    request,
  );
  return noStore(request, { expiresAt: session.expiresAt }, 200, {
    'set-cookie': sessionCookie(session.token, session.expiresAt),
  });
});
