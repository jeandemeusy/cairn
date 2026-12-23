import { badRequest } from '../api/errors';
import { rangeDays, rangeInterval } from './transform';
import { parseRange } from './range';

/**
 * What chart SQL may write between braces: `{{result}}`, a dashboard variable
 * `{{name}}` bound as text, or a part of a time range variable:
 *
 *   {{range.unit}}       'day' up to 31 days, 'week' beyond
 *   {{range.first_day}}  the first and last day of the window, as dates;
 *   {{range.last_day}}   infinite on a side the window leaves open
 */
export const PLACEHOLDER =
  /\{\{\s*([a-z_][a-z0-9_]*)(?:\.(unit|first_day|last_day))?\s*\}\}/g;

export type RangePart = 'unit' | 'first_day' | 'last_day';

/** The variables some chart SQL reads, `{{result}}` aside. */
export function sqlVariables(sql: string): string[] {
  const names = new Set<string>();
  for (const [, name] of sql.matchAll(PLACEHOLDER))
    if (name !== 'result') names.add(name);
  return [...names];
}

/** The variables whose time range parts some chart SQL reads. */
export function sqlRanges(sql: string): string[] {
  return [
    ...new Set(
      [...sql.matchAll(PLACEHOLDER)]
        .filter(([, , part]) => part)
        .map(([, name]) => name),
    ),
  ];
}

/** The SQL for a part of a range, its value going through `bind`. */
export function rangePartSql(
  part: RangePart,
  value: string | undefined,
  bind: (value: string) => string,
): string {
  // Reading the interval also refuses text that is no range at all.
  const range = parseRange(value);
  if (range?.kind !== 'absolute') rangeInterval(value);
  switch (part) {
    case 'unit':
      return `${bind((rangeDays(value) ?? Infinity) <= 31 ? 'day' : 'week')}::text`;
    case 'first_day':
      if (range?.kind === 'absolute') return `${bind(range.from)}::date`;
      if (range?.kind === 'relative')
        return `((current_date - ${bind(rangeInterval(value) ?? '')}::interval)::date + 1)`;
      return "'-infinity'::date";
    case 'last_day':
      return range?.kind === 'absolute'
        ? `${bind(range.to)}::date`
        : "'infinity'::date";
    default:
      throw badRequest(`Unknown range part ${String(part)}`);
  }
}
