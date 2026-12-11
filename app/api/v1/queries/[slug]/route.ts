import { seesEverything } from '@/lib/auth/audience';
import {
  noStore,
  audienceFor,
  readBody,
  requireEditor,
  route,
} from '@/lib/api/handler';
import { storedStatus } from '@/lib/query/fragments';
import { nudgeScheduler } from '@/lib/query/scheduler';
import { archiveQuery, requireQuery, updateQuery } from '@/lib/query/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

/** One query with its current SQL. Public and unlisted queries are readable by anyone. */
export const GET = route(async (request: Request, context: Context) => {
  const { slug } = await context.params;
  const audience = await audienceFor(request);
  const editor = seesEverything(audience);
  const query = await requireQuery(slug, audience);
  // Where its stored rows stand: for editors, who can fix a failed refresh.
  return noStore(request, {
    query,
    ...(editor && query.kind === 'fragment' && query.refreshSeconds !== null
      ? { stored: await storedStatus(query) }
      : {}),
  });
});

/**
 * Changes a query's metadata: title, description, visibility, combine,
 * refreshSeconds. SQL changes go through /versions.
 */
export const PATCH = route(async (request: Request, context: Context) => {
  const principal = await requireEditor(request);
  const { slug } = await context.params;
  const query = await updateQuery(slug, await readBody(request), principal);
  nudgeScheduler();
  return noStore(request, { query });
});

/** Archives the query. Its versions and results stay on record. */
export const DELETE = route(async (request: Request, context: Context) => {
  await requireEditor(request);
  const { slug } = await context.params;
  await archiveQuery(slug);
  return noStore(request, { ok: true });
});
