import { noStore, readBody, requireEditor, route } from '@/lib/api/handler';
import { embedPolicy } from '@/lib/embed/origins';
import { createEmbedToken, listEmbedTokens } from '@/lib/embed/tokens';
import { requireDashboard } from '@/lib/viz/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

/** The embed tokens of a dashboard, with who made them and when each was last used. Never a secret. */
export const GET = route(async (request: Request, context: Context) => {
  await requireEditor(request);
  const { slug } = await context.params;
  await requireDashboard(slug, 'editor');
  return noStore(request, {
    embeds: await listEmbedTokens(slug),
    // Where a link may be framed, so the dialog can say so.
    frame: embedPolicy(process.env.CAIRN_EMBED_ORIGINS),
  });
});

/**
 * Makes a token that shows one chart of this dashboard in a frame on another
 * site: `{ visualization, label?, expiresInDays?, filters? }`. `filters` are
 * dashboard filter values (`{ client: "0x…" }`) fixed into the link, for a chart
 * that needs one. The answer carries the
 * link's path once; the secret is not kept and cannot be read again.
 */
export const POST = route(async (request: Request, context: Context) => {
  const principal = await requireEditor(request);
  const { slug } = await context.params;
  await requireDashboard(slug, 'editor');
  const { visualization, label, expiresInDays, filters } = await readBody(request);
  const { token, embed } = await createEmbedToken(
    { userId: principal.userId, name: principal.username },
    { dashboard: slug, visualization, label, expiresInDays, filters },
  );
  return noStore(request, { embed, path: `/embed/${token}` }, 201);
});
