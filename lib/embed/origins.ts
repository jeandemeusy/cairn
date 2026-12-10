/**
 * The sites allowed to show an embedded tile in a frame.
 *
 * `CAIRN_EMBED_ORIGINS` is a comma-separated list such as
 * `https://wiki.example.org,https://*.example.com`. It becomes the
 * `frame-ancestors` of the embed route and of nothing else: every other route
 * is sent with `'none'` and `X-Frame-Options: DENY`. With the variable unset,
 * nothing may frame even an embed.
 *
 * Each entry is checked against a strict shape rather than passed on, because
 * it ends up in a response header: a stray `;` or space would add a directive.
 */

/** scheme, an optional `*.` for subdomains, a host, an optional port. */
const ORIGIN = /^https?:\/\/(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/i;

export function embedOrigins(value: string | undefined): string[] {
  const origins: string[] = [];
  for (const entry of (value ?? '').split(',')) {
    const origin = entry.trim().replace(/\/+$/, '');
    if (!origin) continue;
    // A wildcard alone, or on a bare top-level name, would admit everyone.
    if (!ORIGIN.test(origin) || /^https?:\/\/\*\.[^.]+(:\d+)?$/i.test(origin)) {
      continue;
    }
    if (!origins.includes(origin)) origins.push(origin);
  }
  return origins;
}

/** Whether a path is the embed route, and so may be framed. */
export function isEmbedPath(pathname: string): boolean {
  return pathname === '/embed' || pathname.startsWith('/embed/');
}

/** The `frame-ancestors` source list for a path. */
export function frameAncestors(
  pathname: string,
  value: string | undefined = process.env.CAIRN_EMBED_ORIGINS,
): string {
  if (!isEmbedPath(pathname)) return "'none'";
  const origins = embedOrigins(value);
  return origins.length ? origins.join(' ') : "'none'";
}
