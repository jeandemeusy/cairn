import { HttpError, badRequest } from '@/lib/api/errors';
import { assertSameOrigin, noStore, readBody, route } from '@/lib/api/handler';
import { authenticate, endSession, sessionCookie } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

/**
 * Signs in.
 *
 * `{ "username": "<email>", "password": "…" }` signs in as that account.
 * `{ "password": "…" }` alone signs in as the environment-managed `super-admin`
 * account, the way in when no one else can be.
 */
export const POST = route(async (request: Request) => {
  assertSameOrigin(request);
  const body = await readBody(request);
  const password = body.password;
  const username = body.username;
  if (typeof password !== 'string' || !password) {
    throw badRequest('password is required');
  }
  if (password.length > 1024) throw new HttpError(401, 'Invalid credentials.');
  if (username !== undefined && typeof username !== 'string') {
    throw badRequest('username must be a string');
  }
  const { token, expiresAt, principal } = await authenticate(
    { password, username },
    request,
  );
  // Signing in again must not leave the session the browser already held
  // alive behind the new one.
  await endSession(request);
  return noStore(
    request,
    {
      user: {
        username: principal.username,
        email: principal.email,
        role: principal.role,
      },
      expiresAt,
    },
    200,
    { 'set-cookie': sessionCookie(token, expiresAt) },
  );
});
