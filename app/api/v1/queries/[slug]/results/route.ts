import { seesEverything } from '@/lib/auth/audience';
import { limitReader } from '@/lib/api/rate-limit';
import { badRequest, notFound } from '@/lib/api/errors';
import {
  integerParam,
  audienceFor,
  route,
  suppliedFromSearch,
} from '@/lib/api/handler';
import { forReader, readerNetworks } from '@/lib/api/reader';
import { json } from '@/lib/http';
import { networks, targetNetworks } from '@/lib/query/networks';
import { restrictTargets } from '@/lib/query/sources';
import { readResult } from '@/lib/query/results';
import { listVersions, requireQuery } from '@/lib/query/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

/**
 * The stored result of a query. Never runs the query.
 *
 *   ?network=jura|all     default all
 *   ?limit=1000&offset=0  rows, at most 50,000 per page
 *   ?p.<name>=<value>     parameter values; defaults otherwise
 *   ?version=<n>          an earlier version's result, while it is kept
 */
export const GET = route(async (request: Request, context: Context) => {
  const { slug } = await context.params;
  const audience = await audienceFor(request);
  const editor = seesEverything(audience);
  if (audience === 'public') limitReader(request);
  const query = await requireQuery(slug, audience);
  const url = new URL(request.url);

  let version = query.current ?? undefined;
  const wanted = url.searchParams.get('version');
  if (wanted !== null) {
    const number = Number(wanted);
    if (!Number.isInteger(number) || number < 1) {
      throw badRequest('version must be a positive integer');
    }
    version = (await listVersions(slug)).find(
      (entry) => entry.version === number,
    );
    if (!version) throw notFound(`Query "${slug}" has no version ${number}`);
  }

  // Only the sources the query runs on: a list on the query is authoritative,
  // and one asked for outside it is refused with the sources it does run on.
  const asked = targetNetworks(url.searchParams.get('network'));
  const targets = restrictTargets(
    asked,
    query.networks,
    networks().map((entry) => entry.id),
  );
  if (!targets.length) {
    throw badRequest(
      `"${slug}" runs on ${query.networks?.join(', ')}, not on ${asked.map((entry) => entry.id).join(', ')}`,
    );
  }

  const page = await readResult({
    query,
    version,
    targets,
    supplied: suppliedFromSearch(url),
    limit: integerParam(url, 'limit', 1_000, 50_000),
    offset: integerParam(url, 'offset', 0, 100_000_000),
  }).catch((error: unknown) => {
    throw editor ? error : forReader(error);
  });
  if (!editor) page.networks = readerNetworks(page.networks);
  return json(request, page, {
    headers: {
      'cache-control':
        query.visibility === 'private'
          ? 'no-store'
          : 'public, max-age=15, stale-while-revalidate=60',
    },
  });
});
