import { HttpError, badRequest } from '@/lib/api/errors';
import { assertSameOrigin, noStore, readBody, route } from '@/lib/api/handler';
import { limitLinkAccept } from '@/lib/api/rate-limit';
import { acceptLink, previewLink } from '@/lib/auth/accounts';
import { sessionCookie } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

const tokenOf = (value: unknown): string => {
  if (typeof value !== 'string' || !value || value.length > 200) {
    throw new HttpError(404, 'This link has expired or was already used.');
  }
  return value;
};

/** What the link is for: an invitation or a reset, and for whom. */
export const GET = route(async (request: Request) => {
  const token = tokenOf(new URL(request.url).searchParams.get('token'));
  return noStore(request, await previewLink(token));
});

/** Spends the link: sets the password and signs the owner in. */
export const POST = route(async (request: Request) => {
  assertSameOrigin(request);
  limitLinkAccept(request);
  const body = await readBody(request);
  if (typeof body.password !== 'string')
    throw badRequest('password is required');
  const { principal, session } = await acceptLink(
    tokenOf(body.token),
    body.password,
    request,
  );
  return noStore(
    request,
    {
      user: {
        username: principal.username,
        email: principal.email,
        role: principal.role,
      },
      expiresAt: session.expiresAt,
    },
    200,
    { 'set-cookie': sessionCookie(session.token, session.expiresAt) },
  );
});
