import 'server-only';

import { markCounted } from '../api/rate-limit';
import { ApiError, type Client, type Params } from '../../mcp/src/api.ts';

/** Route handlers differ in the context they take, so it is passed as what they each declare. */
type Handler = (request: Request, context: never) => Promise<Response>;
type RouteModule = { GET: Handler };

/**
 * The reads the tools make, each mapped to the route handler that answers it
 * on the public API. A path that is not in this table is never fetched: the
 * tools cannot reach anything the table does not name, and `test/mcp-http-table`
 * fails when a tool reads a path that is missing.
 */
const ROUTES: Array<{
  pattern: RegExp;
  names: string[];
  load: () => Promise<RouteModule>;
}> = [
  { pattern: /^\/networks$/, names: [], load: () => import('../../app/api/v1/networks/route') },
  { pattern: /^\/queries$/, names: [], load: () => import('../../app/api/v1/queries/route') },
  { pattern: /^\/queries\/([^/]+)$/, names: ['slug'], load: () => import('../../app/api/v1/queries/[slug]/route') },
  { pattern: /^\/queries\/([^/]+)\/results$/, names: ['slug'], load: () => import('../../app/api/v1/queries/[slug]/results/route') },
  { pattern: /^\/visualizations$/, names: [], load: () => import('../../app/api/v1/visualizations/route') },
  { pattern: /^\/visualizations\/([^/]+)$/, names: ['id'], load: () => import('../../app/api/v1/visualizations/[id]/route') },
  { pattern: /^\/visualizations\/([^/]+)\/data$/, names: ['id'], load: () => import('../../app/api/v1/visualizations/[id]/data/route') },
  { pattern: /^\/dashboards$/, names: [], load: () => import('../../app/api/v1/dashboards/route') },
  { pattern: /^\/dashboards\/([^/]+)$/, names: ['slug'], load: () => import('../../app/api/v1/dashboards/[slug]/route') },
  { pattern: /^\/dashboards\/([^/]+)\/data$/, names: ['slug'], load: () => import('../../app/api/v1/dashboards/[slug]/data/route') },
  { pattern: /^\/lineage$/, names: [], load: () => import('../../app/api/v1/lineage/route') },
];

/** The handler and route parameters for an API path (without `/api/v1`), or null. */
export function resolveRoute(
  path: string,
): { load: () => Promise<RouteModule>; params: Record<string, string> } | null {
  for (const route of ROUTES) {
    const match = route.pattern.exec(path);
    if (!match) continue;
    const params: Record<string, string> = {};
    for (const [index, name] of route.names.entries()) {
      try {
        params[name] = decodeURIComponent(match[index + 1]);
      } catch {
        return null;
      }
    }
    return { load: route.load, params };
  }
  return null;
}

/**
 * The caller's headers for a read: only what a read route uses. The credential,
 * the host and the address headers (the one CAIRN_CLIENT_IP_HEADER names, or
 * X-Forwarded-For) stay; the cookie and every other header, whatever a caller
 * sends, are left behind, so a route that starts reading some header cannot be
 * fed one through this endpoint.
 */
export function readHeaders(from: Request): Headers {
  const keep = ['authorization', 'host', 'x-forwarded-for'];
  const named = process.env.CAIRN_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (named) keep.push(named);
  const headers = new Headers();
  for (const name of keep) {
    const value = from.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('accept', 'application/json');
  return headers;
}

function messageOf(body: unknown, fallback: string): string {
  const error = (body as { error?: unknown } | null)?.error;
  return typeof error === 'string' ? error : fallback;
}

/**
 * A client that answers the tools' reads by calling the API's route handlers in
 * this process, as a GET carrying the caller's own headers (never their
 * cookie): the route reads the token, the address and the audience exactly as
 * for a direct API call, so one MCP request is one audience and one rate
 * limit. It never fetches.
 */
export function inProcessClient(caller: Request): Client {
  const headers = readHeaders(caller);
  const origin = new URL(caller.url).origin;
  return {
    async get(path: string, params: Params = {}) {
      try {
        return await read(path, params);
      } catch (error) {
        if (error instanceof ApiError) throw error;
        // Whatever else went wrong stays on the server: the caller may be anonymous.
        throw new ApiError(500, 'Internal error');
      }
    },
  };

  async function read(path: string, params: Params): Promise<unknown> {
    const found = resolveRoute(path);
    if (!found) {
      throw new Error(`No in-process route for ${path.split('?')[0]}`);
    }
    const url = new URL(`/api/v1${path}`, origin);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const { GET } = await found.load();
    // The endpoint counted this caller's address for the message already.
    const inner = new Request(url, { method: 'GET', headers: new Headers(headers) });
    markCounted(inner);
    const response = await GET(
      inner,
      { params: Promise.resolve(found.params) } as never,
    );
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON: the status says enough.
    }
    if (response.ok) return body;
    if (response.status === 401) {
      throw new ApiError(401, 'The API token is invalid, revoked or expired. Create a new one in Cairn (Settings, API tokens).');
    }
    if (response.status === 404) {
      throw new ApiError(404, `${messageOf(body, 'Not found')}. It does not exist, or it is not readable by this caller.`);
    }
    if (response.status === 429) {
      const wait = response.headers.get('retry-after');
      throw new ApiError(429, `Cairn is rate limiting reads${wait ? `; retry in ${wait} s` : ''}.`);
    }
    throw new ApiError(response.status, messageOf(body, `Cairn answered ${response.status}`));
  }
}
