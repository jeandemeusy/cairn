import 'server-only';

/**
 * A JSON response.
 *
 * It is not compressed here. Next compresses what it serves, with the right
 * Content-Encoding and Vary headers. From 16.5 it also removes a
 * Content-Encoding that a route handler sets on a Response, so a body encoded
 * here reached the client either unlabelled or compressed a second time under
 * one header, which no client can read.
 *
 * `request` is not used. It stays in the signature so that the callers do not
 * change.
 */
export async function json(
  _request: Request,
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> },
): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers,
  });
}
