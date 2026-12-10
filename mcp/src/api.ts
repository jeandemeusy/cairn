/**
 * The only way this server reaches Cairn: GET requests to the public JSON API,
 * with no cookie, no token and no credentials of any kind. What it can read is
 * what an anonymous visitor can read, and it has no method that could change
 * anything, so "read-only" does not depend on a promise in the tools.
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
): Client {
  const base = new URL(baseUrl);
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
          headers: { accept: 'application/json' },
          credentials: 'omit',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new ApiError(0, `Could not reach ${base.origin}: ${reason}`);
      }
      const text = await response.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        // Not JSON: the status below says enough.
      }
      if (response.ok) return body;
      if (response.status === 404) {
        throw new ApiError(
          404,
          `${messageOf(body, 'Not found')}. It does not exist, or it is not public: this server reads only what an anonymous visitor can.`,
        );
      }
      if (response.status === 429) {
        const wait = response.headers.get('retry-after');
        throw new ApiError(
          429,
          `Cairn is rate limiting anonymous reads${wait ? `; retry in ${wait} s` : ''}.`,
        );
      }
      throw new ApiError(
        response.status,
        messageOf(body, `Cairn answered ${response.status}`),
      );
    },
  };
}
