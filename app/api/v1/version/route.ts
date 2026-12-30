import { noStore, optionalMember, route } from '@/lib/api/handler';
import { HttpError } from '@/lib/api/errors';
import { appVersion } from '@/lib/version';

export const dynamic = 'force-dynamic';

/** What the server is running, for anyone signed in. */
export const GET = route(async (request: Request) => {
  if (!(await optionalMember(request))) {
    throw new HttpError(401, 'Sign in first.');
  }
  return noStore(request, appVersion());
});
