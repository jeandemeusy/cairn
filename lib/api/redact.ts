/**
 * Keeps credentials out of the server log. A token pasted where a slug goes
 * ends up in the request path and in error messages; this masks API tokens
 * (and the percent-encoded form of the path) and Bearer values, whatever
 * they sit in. Anything that is not a string is returned as it is.
 */
const TOKEN = /cairn_t_[A-Za-z0-9_-]{20,}/g;
const BEARER = /\b(bearer(?:\s|%20)+)[A-Za-z0-9._~+/=-]+/gi;

export function redact(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  let text = value;
  try {
    text = decodeURIComponent(text);
  } catch {
    // Not valid percent-encoding: scan it as it is.
  }
  return text.replace(TOKEN, 'cairn_t_[redacted]').replace(BEARER, '$1[redacted]');
}
