import {
  noStore,
  readBody,
  requireSession,
  route,
} from '@/lib/api/handler';
import { createApiToken, listApiTokens } from '@/lib/auth/api-tokens';

export const dynamic = 'force-dynamic';

/** The caller's own tokens: when each was made, last used and ends. Never a secret. */
export const GET = route(async (request: Request) => {
  const owner = await requireSession(request);
  return noStore(request, { tokens: await listApiTokens(owner) });
});

/**
 * Makes a token for the caller: `{label?, expiresInDays?}`. The secret is in
 * the answer once and is not kept.
 */
export const POST = route(async (request: Request) => {
  const owner = await requireSession(request);
  const body = await readBody(request);
  const { token, apiToken } = await createApiToken(
    owner,
    { label: body.label, expiresInDays: body.expiresInDays },
    request,
  );
  return noStore(request, { token: apiToken, secret: token }, 201);
});
