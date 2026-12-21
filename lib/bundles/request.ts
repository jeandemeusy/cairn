import 'server-only';

import { badRequest } from '../api/errors';
import { fetchBundle } from './fetch';
import { INLINE_SOURCE } from './install';
import { parseBundle, type Bundle } from './format';

/** The bundle a request carries: inline, or at a URL the server downloads. */
export async function bundleFrom(
  body: Record<string, unknown>,
): Promise<Bundle> {
  if (body.bundle !== undefined) return parseBundle(body.bundle);
  if (typeof body.url === 'string' && body.url.trim())
    return parseBundle(await fetchBundle(body.url));
  throw badRequest('Send a bundle, or the URL of one');
}

/**
 * Where that bundle comes from, to tell a same-named bundle from elsewhere:
 * its URL without the fragment (`#sha256=` pin included), the credentials and
 * the query string, which can all carry secrets and are never stored or
 * shown. A bundle sent as is has no origin to compare: all of those are
 * `inline`.
 */
export function sourceOf(body: Record<string, unknown>): string {
  if (body.bundle !== undefined || typeof body.url !== 'string')
    return INLINE_SOURCE;
  try {
    const url = new URL(body.url.trim());
    url.hash = '';
    url.username = '';
    url.password = '';
    url.search = '';
    return url.toString();
  } catch {
    return INLINE_SOURCE;
  }
}
