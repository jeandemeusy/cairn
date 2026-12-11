/**
 * Where to send someone after they sign in: a path on this site, or `/`.
 *
 * Browsers treat a backslash, tab or newline inside a leading `/` like the
 * slashes of `//host`, so a prefix check on the raw text is not enough. The
 * value is resolved the way a browser would resolve it, against a throwaway
 * origin, and only a result that stays on that origin counts.
 */
const BASE = 'http://redirect-base.invalid';

export function safeRedirect(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/';
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return '/';
  }
  if (url.origin !== BASE) return '/';
  // A second slash, a backslash or a control character right after the first
  // slash, even percent-encoded, is a host in the making if something later
  // decodes the path: refuse it.
  let decoded = url.pathname;
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return '/';
  }
  // oxlint-disable-next-line no-control-regex -- control characters are the point
  if (!/^\/(?![/\\\u0000-\u0020])/.test(decoded)) return '/';
  if (!/^\/(?![/\\])/.test(url.pathname)) return '/';
  return url.pathname + url.search + url.hash;
}
