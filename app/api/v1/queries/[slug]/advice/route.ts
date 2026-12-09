import {
  noStore,
  readBody,
  requireEditor,
  route,
  suppliedFromBody,
} from '@/lib/api/handler';
import { badRequest } from '@/lib/api/errors';
import { preview } from '@/lib/query/execute';
import { targetNetworks } from '@/lib/query/networks';
import { adviseOnPlan } from '@/lib/query/plan-advice';
import { requireQuery } from '@/lib/query/store';
import { queryTargets } from '@/lib/viz/dashboard-data';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

/** Planning is quick; a plan that takes longer is not one to wait for. */
const PLAN_TIMEOUT_SECONDS = 10;

/**
 * Why a query is slow, from its plan: `{ "network": "jura", "values": {...} }`.
 *
 * Compiles the query's current version as a run would, with fragments, stored
 * fragments and default parameter values, and asks the data source for its
 * plan with EXPLAIN, never ANALYZE, so the query itself is not executed. The
 * answer is built from the planner's estimates.
 */
export const POST = route(async (request: Request, context: Context) => {
  await requireEditor(request);
  const { slug } = await context.params;
  const query = await requireQuery(slug, 'editor');
  if (!query.current) throw badRequest(`Query "${slug}" has no version`);
  const body = await readBody(request);
  const network = typeof body.network === 'string' ? body.network : null;
  const targets =
    query.kind === 'fragment'
      ? targetNetworks(network)
      : await queryTargets(slug, network);
  if (!targets.length)
    throw badRequest(`"${slug}" has no data source to plan on`);

  const planned = await preview(
    query.current,
    suppliedFromBody(body),
    // One data source is enough to read a plan from.
    targets.slice(0, 1),
    1,
    { timeoutSeconds: PLAN_TIMEOUT_SECONDS, query: slug, explain: 'json' },
  );
  const advice = adviseOnPlan(planned.rows[0]?.[0]);
  if (!advice) throw badRequest('The data source returned no readable plan');
  return noStore(request, {
    query: slug,
    version: query.current.version,
    network: planned.networks[0].id,
    estimate: true,
    ...advice,
  });
});
