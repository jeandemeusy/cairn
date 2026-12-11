/**
 * Splits SQL into code and everything that is not code.
 *
 * Template placeholders, statement separators and positional parameters only
 * mean something in code: `'{{x}}'` is a string, `-- ;` is a comment. This
 * scanner follows PostgreSQL's lexical rules closely enough to tell them apart:
 * quoted strings (including E'' escapes), quoted identifiers, line comments,
 * nested block comments and dollar-quoted bodies.
 */

export type Segment = { code: boolean; text: string };

const IDENTIFIER_CHAR = /[A-Za-z0-9_$\u0080-￿]/;
const DOLLAR_TAG = /^\$([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/;

export function segments(sql: string): Segment[] {
  const out: Segment[] = [];
  let code = '';
  let index = 0;

  const flushCode = () => {
    if (code) out.push({ code: true, text: code });
    code = '';
  };
  const literal = (end: number) => {
    flushCode();
    out.push({ code: false, text: sql.slice(index, end) });
    index = end;
  };

  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];
    const previous = index > 0 ? sql[index - 1] : '';

    if (char === '-' && next === '-') {
      // PostgreSQL ends a line comment at \r as well as \n.
      const lf = sql.indexOf('\n', index);
      const cr = sql.indexOf('\r', index);
      const end = lf < 0 ? cr : cr < 0 ? lf : Math.min(lf, cr);
      literal(end < 0 ? sql.length : end);
      continue;
    }
    if (char === '/' && next === '*') {
      let depth = 1;
      let cursor = index + 2;
      while (cursor < sql.length && depth > 0) {
        if (sql[cursor] === '/' && sql[cursor + 1] === '*') {
          depth += 1;
          cursor += 2;
        } else if (sql[cursor] === '*' && sql[cursor + 1] === '/') {
          depth -= 1;
          cursor += 2;
        } else {
          cursor += 1;
        }
      }
      literal(cursor);
      continue;
    }
    if (char === "'") {
      // E'…' strings honour backslash escapes; standard strings do not.
      const escaped =
        (previous === 'E' || previous === 'e') &&
        !(index > 1 && IDENTIFIER_CHAR.test(sql[index - 2]));
      let cursor = index + 1;
      while (cursor < sql.length) {
        if (escaped && sql[cursor] === '\\') {
          cursor += 2;
        } else if (sql[cursor] === "'") {
          if (sql[cursor + 1] === "'") cursor += 2;
          else {
            cursor += 1;
            break;
          }
        } else {
          cursor += 1;
        }
      }
      literal(Math.min(cursor, sql.length));
      continue;
    }
    if (char === '"') {
      let cursor = index + 1;
      while (cursor < sql.length) {
        if (sql[cursor] === '"') {
          if (sql[cursor + 1] === '"') cursor += 2;
          else {
            cursor += 1;
            break;
          }
        } else {
          cursor += 1;
        }
      }
      literal(Math.min(cursor, sql.length));
      continue;
    }
    if (char === '$' && !(previous && IDENTIFIER_CHAR.test(previous))) {
      const match = DOLLAR_TAG.exec(sql.slice(index));
      if (match) {
        const tag = match[0];
        const close = sql.indexOf(tag, index + tag.length);
        literal(close < 0 ? sql.length : close + tag.length);
        continue;
      }
    }
    code += char;
    index += 1;
  }
  flushCode();
  return out;
}

/** Whether SQL is a query (a relation) rather than an expression. */
export function isRelation(sql: string): boolean {
  const code = segments(sql)
    .filter((segment) => segment.code)
    .map((segment) => segment.text)
    .join(' ');
  if (!/^[\s(]*(select|with|values|table)\b/i.test(code)) return false;
  // `(SELECT …)` on its own is a scalar subquery — a value — while
  // `(SELECT …) UNION (SELECT …)` is a query: only a body that is one
  // parenthesised group from start to end reads as a value.
  const trimmed = code.trim();
  if (!trimmed.startsWith('(')) return true;
  let depth = 0;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '(') depth++;
    else if (trimmed[i] === ')' && --depth === 0)
      return i !== trimmed.length - 1;
  }
  return true;
}

const IDENT = '[a-z_][a-z0-9_$]*';
const CTE = new RegExp(
  `\\b(${IDENT})\\s*(?:\\([^()]*\\)\\s*)?as\\s+(?:not\\s+)?(?:materialized\\s+)?\\(\\s*(?:select|with|values|table)\\b`,
  'g',
);
const TABLE_REFERENCE = new RegExp(
  `\\b(?:from|join)\\s+(?:only\\s+)?(?:lateral\\s+)?(${IDENT})(?:\\s*\\.\\s*(${IDENT}))?(\\s*\\()?`,
  'g',
);

/**
 * The tables a statement reads from `known` — a data source's table names —
 * other than rows of its own CTEs and tables of `keepSchema`.
 *
 * Reads the names after FROM and JOIN in code only, so it knows nothing of
 * comma joins and can be fooled by an expression that happens to read like a
 * table; it errs towards naming a table that is not one, which only keeps a
 * query on the data source. A function call after FROM is not a table.
 */
export function foreignTables(
  sql: string,
  known: ReadonlySet<string>,
  keepSchema: string,
): string[] {
  const code = segments(sql)
    .filter((segment) => segment.code)
    .map((segment) => segment.text)
    .join(' ')
    .toLowerCase();
  const own = new Set<string>();
  for (const match of code.matchAll(CTE)) own.add(match[1]);
  const found = new Set<string>();
  for (const match of code.matchAll(TABLE_REFERENCE)) {
    if (match[3]) continue;
    const [, first, second] = match;
    if (second) {
      if (first !== keepSchema) found.add(`${first}.${second}`);
    } else if (!own.has(first) && known.has(first)) {
      found.add(first);
    }
  }
  return [...found];
}
