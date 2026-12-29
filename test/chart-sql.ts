import {
  PLACEHOLDER,
  rangePartSql,
  type RangePart,
} from '../lib/viz/placeholders';

/**
 * Chart SQL with its placeholders filled in the way run.ts does: `result` is
 * the relation it reads, and what it binds goes after `values`.
 */
export function expandChartSql(
  sql: string,
  result: string,
  vars: Record<string, string | undefined>,
  values: unknown[] = [],
): { text: string; values: unknown[] } {
  const bound = [...values];
  const bind = (value: unknown) => `$${bound.push(value)}`;
  const text = sql.replace(
    PLACEHOLDER,
    (_, name: string, part: RangePart | undefined) =>
      name === 'result'
        ? `(${result})`
        : part
          ? rangePartSql(part, vars[name], bind)
          : `${bind(vars[name] ?? null)}::text`,
  );
  return { text, values: bound };
}
