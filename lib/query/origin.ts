import { HttpError } from '../api/errors';

/**
 * From a place in a compiled statement back to the SQL an editor wrote.
 *
 * The database says where a statement is wrong by counting characters in what
 * it was sent, which is not what was typed: fragments are inlined, placeholders
 * become $n, event topics become hashes.
 */

/** Where the text from `at` on, in the statement, comes from. */
export type Origin = {
  at: number;
  /** The offset it has in the query's own SQL. */
  source: number;
  /** Copied as written, so later characters are found by counting on. */
  exact: boolean;
  /** Set for text of an inlined fragment; `source` is then where it is named. */
  fragment?: { slug: string; sql: string; source: number; exact: boolean };
};

/** A place in a query's SQL: line and column from 1, `offset` from 0. */
export type SqlPosition = {
  line: number;
  column: number;
  offset: number;
  /** The innermost fragment it is in; the rest is where the query names it. */
  fragment?: { slug: string; line: number };
};

function lineAt(sql: string, offset: number): SqlPosition {
  const at = Math.max(0, Math.min(offset, sql.length));
  const before = sql.slice(0, at).split('\n');
  return {
    line: before.length,
    column: before[before.length - 1].length + 1,
    offset: at,
  };
}

/** The place `offset` of the statement stands for, in `sql` or a fragment. */
export function locate(
  origins: Origin[],
  sql: string,
  offset: number,
): SqlPosition | null {
  const origin = origins.findLast((entry) => entry.at <= offset);
  if (!origin) return null;
  const into = offset - origin.at;
  const { fragment } = origin;
  return {
    ...lineAt(sql, origin.source + (origin.exact ? into : 0)),
    ...(fragment
      ? {
          fragment: {
            slug: fragment.slug,
            line: lineAt(
              fragment.sql,
              fragment.source + (fragment.exact ? into : 0),
            ).line,
          },
        }
      : {}),
  };
}

/** The statement's offset for a position the database counted, in characters. */
export function offsetOf(statement: string, position: number): number {
  let offset = 0;
  for (let left = position - 1; left > 0 && offset < statement.length; left -= 1)
    offset += statement.codePointAt(offset)! > 0xffff ? 2 : 1;
  return offset;
}

/**
 * An error in SQL, told where: at `offset` of `sql`, the query's own or, with
 * `slug`, a fragment's. Passing up through the fragments that name one
 * another, it keeps the innermost and ends with the place in the query.
 */
export function placed(
  error: unknown,
  sql: string,
  offset: number,
  slug: string | null,
): unknown {
  if (!(error instanceof HttpError) || error.status !== 400) return error;
  const known = error.details?.position as Partial<SqlPosition> | undefined;
  // Already placed in this text, more closely than by the call around it.
  if (known && (slug ? known.fragment?.slug === slug : known.line)) return error;
  const here = lineAt(sql, offset);
  const position = slug
    ? { fragment: known?.fragment ?? { slug, line: here.line } }
    : { ...here, ...(known?.fragment ? { fragment: known.fragment } : {}) };
  return new HttpError(error.status, error.message, {
    details: { ...error.details, position },
    headers: error.headers,
  });
}
