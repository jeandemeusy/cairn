import { noStore, optionalMember, route } from '@/lib/api/handler';

export const dynamic = 'force-dynamic';

/** Who the caller is, with their role. Never fails: the answer is just "nobody". */
export const GET = route(async (request: Request) => {
  const principal = await optionalMember(request);
  return noStore(request, {
    user: principal
      ? {
          username: principal.username,
          email: principal.email,
          role: principal.role,
        }
      : null,
  });
});
