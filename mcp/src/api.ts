/**
 * The only way this server reaches Cairn: GET requests to the JSON API, with no
 * cookie. Without a token it reads what an anonymous visitor reads; with a
 * read-only API token it reads what the token's account reads. Cairn refuses a
 * token on anything but GET, and this file has no method that could change
 * anything, so "read-only" does not depend on a promise in the tools. The token
 * goes in the Authorization header and nowhere else: it is never put in a URL,
 * an error or any text this server returns.
 */

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export type Params = Record<string, string | number | undefined>;

export type Client = {
  get(path: string, params?: Params): Promise<unknown>;
};

const TIMEOUT_MS = 20_000;

export const TOKEN_PREFIX = 'cairn_t_';

const TOKEN_SHAPE = /^cairn_t_[A-Za-z0-9_-]{43}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The trimmed token, undefined when none is set. Throws (never with the value) when it
 * is not shaped like a Cairn token, or when it would travel over plain http to a host
 * that is not this machine.
 */
export function parseToken(raw: string | undefined, baseUrl?: string): string | undefined {
  const token = raw?.trim();
  if (!token) return undefined;
  if (!TOKEN_SHAPE.test(token)) {
    throw new Error(`CAIRN_TOKEN is not a Cairn API token: it starts with ${TOKEN_PREFIX} followed by 43 letters, digits, - or _ (create one in Settings, API tokens).`);
  }
  if (baseUrl) {
    const url = new URL(baseUrl);
    if (url.protocol === 'http:' && !LOOPBACK.has(url.hostname)) {
      throw new Error('CAIRN_TOKEN is only sent over https (or to localhost): use an https CAIRN_URL.');
    }
  }
  return token;
}

function messageOf(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const error = (body as { error?: unknown }).error;
    if (typeof error === 'string') return error;
    if (error && typeof error === 'object') {
      const message = (error as { message?: unknown }).message;
      if (typeof message === 'string') return message;
    }
  }
  return fallback;
}

export function createClient(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  token?: string,
): Client {
  const base = new URL(baseUrl);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  // Whatever text leaves this client, the token is not in it.
  const clean = (text: string) => (token ? text.split(token).join('[token]') : text);
  return {
    async get(path, params = {}) {
      const url = new URL(`/api/v1${path}`, base);
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'GET',
          headers,
          credentials: 'omit',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new ApiError(0, clean(`Could not reach ${base.origin}: ${reason}`));
      }
      const text = await response.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        // Not JSON: the status below says enough.
      }
      if (response.ok) return body;
      if (response.status === 401 && token) {
        throw new ApiError(401, 'The API token in CAIRN_TOKEN is invalid, revoked or expired. Create a new one in Cairn (Settings, API tokens).');
      }
      if (response.status === 404) {
        const why = token
          ? 'it is not readable by the account of this API token'
          : 'it is not public: without an API token this server reads only what an anonymous visitor can';
        throw new ApiError(404, clean(`${messageOf(body, 'Not found')}. It does not exist, or ${why}.`));
      }
      if (response.status === 429) {
        const wait = response.headers.get('retry-after');
        throw new ApiError(
          429,
          `Cairn is rate limiting ${token ? 'reads' : 'anonymous reads'}${wait ? `; retry in ${wait} s` : ''}.`,
        );
      }
      throw new ApiError(
        response.status,
        clean(messageOf(body, `Cairn answered ${response.status}`)),
      );
    },
  };
}
