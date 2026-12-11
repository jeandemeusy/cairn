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
  // Only ASCII escapes can make a slash, backslash or control character, so
  // those are decoded one by one. A malformed escape (a lone `%`) and any
  // other byte stay literal, and cannot hide a dangerous escape next to them.
  const decoded = url.pathname.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  // oxlint-disable-next-line no-control-regex -- control characters are the point
  if (!/^\/(?![/\\\u0000-\u0020])/.test(decoded)) return '/';
  if (!/^\/(?![/\\])/.test(url.pathname)) return '/';
  return url.pathname + url.search + url.hash;
}
