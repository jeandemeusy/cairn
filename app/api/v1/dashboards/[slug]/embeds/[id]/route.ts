import { noStore, requireEditor, route } from '@/lib/api/handler';
import { revokeEmbedToken } from '@/lib/embed/tokens';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string; id: string }> };

/** Ends a token: its link stops working on the next request. */
export const DELETE = route(async (request: Request, context: Context) => {
  const principal = await requireEditor(request);
  const { slug, id } = await context.params;
  await revokeEmbedToken(
    { userId: principal.userId, name: principal.username },
    slug,
    id,
  );
  return noStore(request, { revoked: id });
});
