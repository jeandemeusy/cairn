/**
 * Keeps credentials out of the server log, and keeps request-controlled text
 * from forging log lines. A token pasted where a slug goes ends up in the
 * request path and in error messages; this masks API tokens and Bearer
 * values, whatever they sit in, including when some of their characters are
 * percent-encoded. The text is never decoded: what is logged is the original
 * with the secrets replaced and control characters escaped. Anything that is
 * not a string is returned as it is.
 */
const TOKEN = /cairn_t_[A-Za-z0-9_-]{20,}/g;
const BEARER = /\b(bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

/** A control character as a visible escape, so one log entry stays one line. */
export function escapeControl(text: string): string {
  return text.replace(CONTROL, (char) => {
    if (char === '\n') return '\\n';
    if (char === '\r') return '\\r';
    if (char === '\t') return '\\t';
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
}

/**
 * The text with each valid ASCII %XX escape read as the character it stands
 * for, and where each of those characters starts and ends in the original.
 * An invalid or non-ASCII escape stays as the literal characters it is.
 */
function scan(text: string): { plain: string; from: number[]; to: number[] } {
  let plain = '';
  const from: number[] = [];
  const to: number[] = [];
  for (let i = 0; i < text.length;) {
    const escape =
      text[i] === '%'
        ? /^%([0-7][0-9a-fA-F])/.exec(text.slice(i, i + 3))
        : null;
    const length = escape ? 3 : 1;
    plain += escape ? String.fromCharCode(parseInt(escape[1], 16)) : text[i];
    from.push(i);
    to.push(i + length);
    i += length;
  }
  return { plain, from, to };
}

/** Masks tokens and Bearer values in the original text, then escapes control characters. */
export function redact(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const { plain, from, to } = scan(value);
  const found: Array<{ start: number; end: number; with: string }> = [];
  for (const match of plain.matchAll(TOKEN)) {
    const last = match.index + match[0].length - 1;
    found.push({
      start: from[match.index],
      end: to[last],
      with: 'cairn_t_[redacted]',
    });
  }
  for (const match of plain.matchAll(BEARER)) {
    const first = match.index + match[1].length;
    const last = match.index + match[0].length - 1;
    found.push({ start: from[first], end: to[last], with: '[redacted]' });
  }
  found.sort((a, b) => a.start - b.start);
  let out = '';
  let at = 0;
  for (const item of found) {
    if (item.start < at) continue;
    out += value.slice(at, item.start) + item.with;
    at = item.end;
  }
  return escapeControl(out + value.slice(at));
}
