import 'server-only';

import { createHash } from 'node:crypto';

import { handleLine, SUPPORTED_VERSIONS } from '../../mcp/src/protocol.ts';
import { tools } from '../../mcp/src/tools.ts';
import { limitKey, limitReader } from '../api/rate-limit';
import { bearerToken } from '../auth/api-tokens';
import { currentPrincipal } from '../auth/session';
import { HttpError } from '../api/errors';
import { inProcessClient, readHeaders } from './client';

/**
 * The MCP server over HTTP (Streamable HTTP, stateless): `POST /mcp` takes one
 * JSON-RPC message and answers it with one JSON body, or 202 with no body for a
 * notification. No session ids, no server-sent events, no batches.
 *
 * Who is asking is decided by an API token alone. A cookie is never read: this
 * endpoint is for tokens, which leaves nothing a page on another site could
 * ride on. Without a token the caller is an anonymous visitor; with a token
 * that is wrong, revoked or expired the answer is 401, never an anonymous one.
 * A request that carries an Origin header comes from a browser and is refused,
 * which is also what stops DNS rebinding. The tools read through the API's own
 * route handlers in this process (lib/mcp/client.ts), so what a caller sees and
 * how often it may ask are what the API says.
 */

export const MAX_BODY_BYTES = 64 * 1024;

const SERVER = { name: 'cairn', version: '0.1.0' };

/** `CAIRN_MCP=off` (or false, 0, no) takes the endpoint down. Read on every request. */
export function enabled(): boolean {
  return !['off', 'false', '0', 'no'].includes(process.env.CAIRN_MCP?.trim().toLowerCase() ?? '');
}

const HEADERS = {
  'cache-control': 'no-store',
  vary: 'Authorization',
  'content-type': 'application/json; charset=utf-8',
};

/**
 * Anything shaped like a token is blanked in what is sent back. An answer can
 * echo what the caller wrote (a slug in "not found", a tool or method name),
 * and a token must not travel back even then.
 */
const TOKEN_LIKE = /cairn_t_[A-Za-z0-9_-]{8,}/g;

function reply(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body).replace(TOKEN_LIKE, '[token]'), {
    status,
    headers: { ...HEADERS, ...extra },
  });
}

/** An HTTP-level refusal, in the shape of a JSON-RPC error. */
function refuse(status: number, message: string, extra: Record<string, string> = {}): Response {
  const code = status === 400 ? -32600 : -32000;
  return reply({ jsonrpc: '2.0', id: null, error: { code, message } }, status, extra);
}

function off(): Response {
  return new Response(JSON.stringify({ error: 'Not found' }), {
    status: 404,
    headers: HEADERS,
  });
}

/** GET, DELETE and every other method: this endpoint only takes POST. */
export async function notAllowed(): Promise<Response> {
  if (!enabled()) return off();
  return refuse(405, 'Use POST', { allow: 'POST' });
}

/** The body as text, or null when it is longer than the limit. */
async function readCapped(request: Request): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The sha-256 of a token: what the rate limit remembers, never the token. */
const fingerprint = (token: string) =>
  createHash('sha256').update(token).digest('hex').slice(0, 32);

export async function handleMcp(request: Request): Promise<Response> {
  if (!enabled()) return off();
  if (request.method !== 'POST') return refuse(405, 'Use POST', { allow: 'POST' });

  // A browser says where it comes from. None is allowed to call this.
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.has('origin') || (site !== null && site !== 'none')) {
    return refuse(403, 'Requests from a browser page are refused');
  }

  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') {
    return refuse(415, 'Content-Type must be application/json');
  }
  const announced = Number(request.headers.get('content-length') ?? 0);
  if (announced > MAX_BODY_BYTES) {
    return refuse(413, `A message is at most ${MAX_BODY_BYTES} bytes`);
  }
  const version = request.headers.get('mcp-protocol-version');
  if (version !== null && !SUPPORTED_VERSIONS.includes(version)) {
    return refuse(400, `Unsupported protocol version. Supported: ${SUPPORTED_VERSIONS.join(', ')}`);
  }

  try {
    // Per address, before anything is looked up.
    limitReader(request);

    // The credential, if one is offered: a Cairn token and nothing else, and
    // the cookie is not looked at. It is checked as the API checks it, on a
    // read that carries the same headers minus the cookie.
    const offered = (request.headers.get('authorization') ?? '').trim() !== '';
    const token = bearerToken(request);
    if (offered && token === null) throw new HttpError(401, 'Invalid API token.');
    if (token !== null) {
      const check = new Request(new URL('/api/v1/auth/session', request.url), {
        method: 'GET',
        headers: readHeaders(request),
      });
      if (!(await currentPrincipal(check))) throw new HttpError(401, 'Invalid API token.');
      limitKey(`mcp-token:${fingerprint(token)}`);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      return reply(
        { error: error.message },
        error.status,
        error.status === 401 ? { 'www-authenticate': 'Bearer' } : (error.headers ?? {}),
      );
    }
    console.error('POST /mcp', error instanceof Error ? error.message : 'failed');
    return reply({ error: 'Internal error' }, 500);
  }

  const text = await readCapped(request);
  if (text === null) return refuse(413, `A message is at most ${MAX_BODY_BYTES} bytes`);
  if (text.trimStart().startsWith('[')) {
    return refuse(400, 'Batches are not supported: send one message per request');
  }

  try {
    const answer = await handleLine(text, {
      ...SERVER,
      tools,
      client: inProcessClient(request),
    });
    if (answer === null) return new Response(null, { status: 202, headers: HEADERS });
    const failed = (answer as { error?: { code?: number; message?: string } }).error;
    // An unexpected failure (a tool that threw on its own input) keeps its text on the
    // server: the caller may be anonymous and the text can name internals.
    if (failed?.code === -32603) failed.message = 'Internal error';
    const code = failed?.code;
    return reply(answer, code === -32700 || code === -32600 ? 400 : 200);
  } catch (error) {
    console.error('POST /mcp', error instanceof Error ? error.message : 'failed');
    return reply({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }, 500);
  }
}
