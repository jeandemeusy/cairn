import 'server-only';

import { inspect } from 'node:util';

import { audienceOf, type Audience } from '../auth/audience';
import { canEdit, currentPrincipal, type Principal } from '../auth/session';
import { json } from '../http';
import { limitReader, limitUser } from './rate-limit';
import { HttpError, badRequest } from './errors';
import { redact } from './redact';

/**
 * Shared plumbing for the query-store routes: error mapping, JSON bodies, the
 * same-origin check and the editor guard.
 */

/**
 * Whether an unexpected error is the app database being out of reach — down,
 * restarting, refusing connections — rather than a bug. Those answer 503, so
 * the studio can say the store is unavailable instead of "Internal error".
 */
function unreachable(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (typeof code !== 'string') return false;
  return (
    [
      'ECONNREFUSED',
      'ECONNRESET',
      'ENOTFOUND',
      'ETIMEDOUT',
      'EAI_AGAIN',
    ].includes(code) || /^(08|57P0)/.test(code)
  );
}

type Handler<C> = (request: Request, context: C) => Promise<Response>;

/**
 * Wraps a route handler so an HttpError becomes its status and message, and
 * anything else becomes an opaque 500 that is logged server-side.
 */
export function route<C>(handler: Handler<C>): Handler<C> {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (error) {
      if (error instanceof HttpError) {
        return json(
          request,
          { error: error.message, ...error.details },
          {
            status: error.status,
            headers: { 'cache-control': 'no-store', ...error.headers },
          },
        );
      }
      console.error(
        redact(`${request.method} ${new URL(request.url).pathname}`),
        redact(inspect(error, { depth: 3, colors: false })),
      );
      if (unreachable(error)) {
        return json(
          request,
          { error: 'Query storage is unavailable right now.' },
          { status: 503, headers: { 'cache-control': 'no-store' } },
        );
      }
      return json(
        request,
        { error: 'Internal error' },
        { status: 500, headers: { 'cache-control': 'no-store' } },
      );
    }
  };
}

export function noStore(
  request: Request,
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Promise<Response> {
  return json(request, body, {
    status,
    headers: { 'cache-control': 'no-store', ...headers },
  });
}

/** The most a JSON body may weigh unless a route allows more: 1 MiB. */
export const JSON_BODY_MAX_BYTES = 1024 * 1024;

/**
 * The most a bundle sent for import may weigh: 8 MiB. A bundle fetched from a
 * URL is capped at 5 MiB, and one that is pasted in carries its images as
 * base64, which the 1 MiB default would refuse.
 */
export const BUNDLE_BODY_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Reads the whole body, refusing with 413 once it passes `limit` bytes.
 *
 * `Content-Length` is only a hint the client writes, and a chunked body has
 * none, so the cap is enforced on the stream itself: reading stops at the
 * first chunk that crosses it, and nothing past the cap is ever buffered.
 */
export async function readBytes(
  request: Request,
  limit: number,
): Promise<Uint8Array> {
  const tooLarge = () =>
    new HttpError(413, `The request body is larger than ${limit} bytes.`);
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > limit) throw tooLarge();
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Reads a JSON object body, or throws a 400 that says what was wrong, or a 413
 * when it is larger than `limit` bytes (1 MiB unless the route says otherwise).
 */
export async function readBody(
  request: Request,
  limit = JSON_BODY_MAX_BYTES,
): Promise<Record<string, unknown>> {
  const bytes = await readBytes(request, limit);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw badRequest('Body must be JSON');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw badRequest('Body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function allowedHosts(request: Request): Set<string> {
  const hosts = new Set<string>();
  const forwarded = request.headers.get('x-forwarded-host')?.split(',')[0];
  const host = request.headers.get('host');
  if (forwarded) hosts.add(forwarded.trim().toLowerCase());
  if (host) hosts.add(host.trim().toLowerCase());
  for (const origin of (process.env.CAIRN_ALLOWED_ORIGINS ?? '').split(',')) {
    const trimmed = origin.trim();
    if (!trimmed) continue;
    try {
      hosts.add(new URL(trimmed).host.toLowerCase());
    } catch {
      // Ignored rather than fatal: a typo here only narrows what is accepted.
    }
  }
  return hosts;
}

/**
 * Refuses a state-changing request sent from another site.
 *
 * The session cookie is SameSite=Strict, which already keeps it off cross-site
 * requests in current browsers; this is the second lock. Browsers always send
 * Origin on these methods, so a request without one is not a browser and has no
 * ambient cookie to abuse.
 */
export function assertSameOrigin(request: Request): void {
  if (!UNSAFE_METHODS.has(request.method)) return;
  // Browsers say where a request comes from even when they leave out Origin.
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new HttpError(403, 'Cross-origin request refused');
  }
  const origin = request.headers.get('origin');
  if (!origin) return;
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    throw new HttpError(403, 'Cross-origin request refused');
  }
  if (!allowedHosts(request).has(host)) {
    throw new HttpError(403, 'Cross-origin request refused');
  }
}

/**
 * The editor guard: every route that runs SQL ad hoc or changes stored state
 * goes through here, and nothing else decides who may edit. A viewer is signed
 * in but may not.
 */
export async function requireEditor(request: Request): Promise<Principal> {
  assertSameOrigin(request);
  const principal = await currentPrincipal(request);
  if (!principal) throw new HttpError(401, 'Sign in to edit.');
  if (!canEdit(principal)) {
    throw new HttpError(403, 'This account can read but not edit.');
  }
  return principal;
}

/**
 * A signed-in account of any role, by session: for what an account does about
 * itself, such as its tokens. An API token is refused, so a leaked one cannot
 * make another.
 */
export async function requireSession(request: Request): Promise<Principal> {
  assertSameOrigin(request);
  const principal = await currentPrincipal(request);
  if (!principal) throw new HttpError(401, 'Sign in first.');
  if (principal.viaToken) {
    throw new HttpError(403, 'Sign in with a session to do this, not a token.');
  }
  return principal;
}

/** The administrator guard: whoever manages the accounts. */
export async function requireAdmin(request: Request): Promise<Principal> {
  const principal = await requireEditor(request);
  if (principal.viaToken) {
    throw new HttpError(403, 'Sign in with a session to do this, not a token.');
  }
  if (principal.role !== 'admin') {
    throw new HttpError(403, 'Only an administrator can do this.');
  }
  return principal;
}

/**
 * The signed-in account, of any role, or null. For who is looking, not for
 * what they may do: a viewer is a member here and a reader to `optionalEditor`.
 */
export async function optionalMember(
  request: Request,
): Promise<Principal | null> {
  return currentPrincipal(request).catch((error: unknown) => {
    // A token that is wrong or misused is an answer, not a signed-out caller.
    if (error instanceof HttpError) throw error;
    return null;
  });
}

/**
 * The editor, if one is signed in; public routes use it to widen what they
 * show. A viewer is not an editor: they see what a reader sees until the
 * routes are taught the difference.
 */
export async function optionalEditor(
  request: Request,
): Promise<Principal | null> {
  const principal = await optionalMember(request);
  return principal && canEdit(principal) ? principal : null;
}

/**
 * Cache headers for a read whose body depends on who asked.
 *
 * Only an answer for the public may be shared: it is the same for everyone. A
 * signed-in reader, by cookie or by token, gets more (private tiles, failure
 * detail), so their answer is never stored by a shared cache; and an item that
 * is private is not stored at all. `Vary` says what the answer depends on.
 */
export function readCache(
  audience: Audience,
  restricted: boolean,
): Record<string, string> {
  const vary = 'Authorization, Cookie';
  if (restricted) return { 'cache-control': 'no-store', vary };
  if (audience !== 'public')
    return { 'cache-control': 'private, no-store', vary };
  return {
    'cache-control': 'public, max-age=15, stale-while-revalidate=60',
    vary,
  };
}

/**
 * Who a read is for: the public, a signed-in viewer, or an editor. Routes pass
 * it on to decide what they may show.
 */
export async function audienceFor(request: Request): Promise<Audience> {
  return audienceOf((await optionalMember(request))?.role);
}

/**
 * `audienceFor` for the routes that read stored results, with the read rate
 * limit applied: the public per address, a viewer or anyone acting through an
 * API token per account. A signed-in editor's session is not counted.
 */
export async function audienceForRead(request: Request): Promise<Audience> {
  const principal = await optionalMember(request);
  const audience = audienceOf(principal?.role);
  if (audience === 'public') limitReader(request);
  else if (principal && (principal.viaToken || principal.role === 'viewer')) {
    limitUser(request, principal.userId);
  }
  return audience;
}

/** Parameter values from a query string: `?p.start=2026-01-01&p.client=0x…`. */
export function suppliedFromSearch(url: URL): Record<string, unknown> {
  const supplied: Record<string, unknown> = {};
  for (const [key, value] of url.searchParams) {
    if (key.startsWith('p.')) supplied[key.slice(2)] = value;
  }
  return supplied;
}

/** Parameter values from a JSON body's `values` object. */
export function suppliedFromBody(
  body: Record<string, unknown>,
): Record<string, unknown> {
  const values = body.values;
  if (values === undefined || values === null) return {};
  if (typeof values !== 'object' || Array.isArray(values)) {
    throw badRequest('values must be an object');
  }
  return values as Record<string, unknown>;
}

export function integerParam(
  url: URL,
  name: string,
  fallback: number,
  max: number,
): number {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw badRequest(`${name} must be an integer from 0 to ${max}`);
  }
  return value;
}

/** Dashboard variables from a query string: `?v.range=30d&v.client=0x…`. */
export function varsFromSearch(url: URL): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (key.startsWith('v.')) vars[key.slice(2)] = value;
  }
  return vars;
}
