import { badRequest, HttpError } from '../api/errors';
import { asText } from './text';

/**
 * A range variable is `all`, a trailing window (`7d`, `12h`, `2w`, `6m`) or,
 * on a time column, absolute UTC days: `2026-01-31..2026-02-15`, or
 * `2026-01-31..` for "since", ending today. This module is the one place that
 * reads that syntax.
 */

const RELATIVE = /^(\d{1,4})(h|d|w|m)$/;
const ABSOLUTE = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})?$/;
/** Milliseconds in a day, and in an hour. */
export const DAY = 86_400_000;
export const HOUR = DAY / 24;

export type DateRange = {
  /** First day, inclusive, as `YYYY-MM-DD` (UTC). */
  from: string;
  /** Last day, inclusive, as `YYYY-MM-DD` (UTC). */
  to: string;
  /** Whole days covered. */
  days: number;
};

/** The UTC day of a date. */
export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The first day PostgreSQL has (it has no year 0). */
export const MIN_DAY = '0001-01-01';

/** Whether text is a real UTC day, `YYYY-MM-DD`, from year 1 on. */
export function isRealDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || text < MIN_DAY) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  // Date.parse rolls 2026-02-31 over to March, so compare the round trip.
  return Number.isFinite(time) && utcDay(new Date(time)) === text;
}

function dayNumber(text: string, label: string): number {
  if (text < MIN_DAY)
    throw badRequest(`Range ${label} ${text} is before year 1`);
  if (!isRealDay(text))
    throw badRequest(`Range ${label} ${text} is not a real date`);
  return Date.parse(`${text}T00:00:00Z`) / DAY;
}

/**
 * Parses an absolute range variable, or returns null for anything that is not
 * written in that form (a preset like `7d`, `all`). The end defaults to today
 * and both days are inclusive; invalid dates, a start after the end and days
 * in the future are rejected.
 */
export function parseDateRange(
  value: unknown,
  now: Date = new Date(),
): DateRange | null {
  if (typeof value !== 'string') return null;
  const parts = splitAbsoluteRange(value);
  if (!parts) return null;
  const today = utcDay(now);
  const from = parts.from;
  const to = parts.to || today;
  const start = dayNumber(from, 'start');
  const end = dayNumber(to, 'end');
  if (from > today) throw badRequest(`Range start ${from} is in the future`);
  if (to > today) throw badRequest(`Range end ${to} is in the future`);
  if (start > end)
    throw badRequest(`Range start ${from} is after its end ${to}`);
  return { from, to, days: end - start + 1 };
}

export type RelativeUnit = 'h' | 'd' | 'w' | 'm';

/**
 * What each trailing-window unit means: the days it spans per count (a month
 * counts as 31, the widest) and its PostgreSQL interval unit.
 */
export const RELATIVE_UNITS: Record<
  RelativeUnit,
  { hours: number; interval: string }
> = {
  // In whole hours, so a count of them divides by 24 exactly as before.
  h: { hours: 1, interval: 'hours' },
  d: { hours: 24, interval: 'days' },
  w: { hours: 7 * 24, interval: 'weeks' },
  m: { hours: 31 * 24, interval: 'months' },
};

export type Range =
  | { kind: 'all' }
  | { kind: 'relative'; count: number; unit: RelativeUnit }
  | ({ kind: 'absolute' } & DateRange);

/**
 * The two days of an absolute range as written, without checking them (the
 * end is empty for a since range), or null if it is not written that way.
 * Safe to call while rendering; `parseRange` is the checked reading.
 */
export function splitAbsoluteRange(
  value: unknown,
): { from: string; to: string } | null {
  if (typeof value !== 'string') return null;
  const match = ABSOLUTE.exec(value.trim());
  return match ? { from: match[1], to: match[2] ?? '' } : null;
}

/**
 * Reads a range variable: `all` (also empty or missing), a trailing window or
 * an absolute range. Null for anything else; an absolute range that is
 * written right but wrong (see `parseDateRange`) throws a 400.
 */
export function parseRange(value: unknown, now?: Date): Range | null {
  if (value === undefined || value === null || value === '' || value === 'all')
    return { kind: 'all' };
  const relative = RELATIVE.exec(asText(value));
  if (relative)
    return {
      kind: 'relative',
      count: Number(relative[1]),
      unit: relative[2] as RelativeUnit,
    };
  const absolute = parseDateRange(value, now);
  return absolute ? { kind: 'absolute', ...absolute } : null;
}

/**
 * The last day the data of a chart can reach, from its range steps and the
 * dashboard's variables. Chained range steps intersect, so this is the
 * earliest end among absolute ranges; a trailing window, a preset, `all` and a
 * since range end today, which no day can precede, so they never lower it. SQL
 * that reads `{{range.last_day}}` or `{{range.end}}` ends there too.
 * Undefined when nothing ends before today. The day is as written, unchecked.
 */
export function rangeEndDay(
  steps: Array<{ op: string; window?: unknown; var?: string }> | undefined,
  vars: Record<string, string | undefined>,
  sql = '',
): string | undefined {
  let end: string | undefined;
  const read = [...sql.matchAll(/\{\{\s*(\w+)\.(?:last_day|end)\s*\}\}/g)].map(
    ([, name]) => ({ op: 'range', window: undefined, var: name }),
  );
  for (const step of [...(steps ?? []), ...read]) {
    if (step.op !== 'range') continue;
    const value =
      typeof step.window === 'string' ? step.window : vars[step.var ?? 'range'];
    const to = splitAbsoluteRange(value)?.to;
    if (to && (!end || to < end)) end = to;
  }
  return end;
}

/** SQL that groups by the hour, or by the range's own unit. */
const HOURLY_SQL = /\{\{\s*\w+\.unit\s*\}\}|date_trunc\(\s*'hour'/i;

/**
 * The first and last hour a chart grouped by hour covers, from its range steps
 * and the dashboard's variables, so its axis spans the window whatever the
 * data. Undefined for a chart that does not group by hour, a window over 2 days
 * (which `auto` groups by day) and one that counts back from the newest row.
 */
export function hourWindow(
  config:
    | {
        steps: Array<{
          op: string;
          unit?: unknown;
          window?: unknown;
          var?: string;
          anchor?: string;
        }>;
        sql?: string;
      }
    | undefined,
  vars: Record<string, string | undefined>,
  now: Date = new Date(),
): { from: number; to: number } | undefined {
  if (
    !config ||
    !(
      HOURLY_SQL.test(config.sql ?? '') ||
      config.steps.some(
        ({ op, unit }) => op === 'bucket' && (unit === 'auto' || unit === 'hour'),
      )
    )
  )
    return undefined;
  const hour = (time: number) => Math.floor(time / HOUR) * HOUR;
  let from = -Infinity;
  let to = hour(now.getTime());
  for (const step of config.steps) {
    if (step.op !== 'range') continue;
    const value =
      typeof step.window === 'string' ? step.window : vars[step.var ?? 'range'];
    const relative = RELATIVE.exec(value ?? '');
    const days = splitAbsoluteRange(value);
    if (relative && step.anchor === 'now') {
      const { hours } = RELATIVE_UNITS[relative[2] as RelativeUnit];
      from = Math.max(
        from,
        hour(now.getTime() - Number(relative[1]) * hours * HOUR),
      );
    } else if (days && isRealDay(days.from)) {
      from = Math.max(from, Date.parse(days.from));
      if (isRealDay(days.to))
        to = Math.min(to, Date.parse(days.to) + DAY - HOUR);
    }
  }
  return to >= from && to - from <= 2 * DAY ? { from, to } : undefined;
}

const isPreset = (option: string) => RELATIVE.test(option);

/**
 * Whether a variable's options make it a time range: at least one trailing
 * window, and nothing but windows and `all`. A block-count range, a select or
 * a lone `all` is not.
 */
export function isTimeRangeOptions(options: string[] | undefined): boolean {
  return (
    !!options?.some(isPreset) &&
    options.every((option) => option === 'all' || isPreset(option))
  );
}

const UNIT_WORDS: Record<RelativeUnit, string> = {
  h: 'hour',
  d: 'day',
  w: 'week',
  m: 'month',
};

/**
 * What a trailing window that is not among a time range variable's options
 * reads as (`2d` is "2 days"), or null for an option or anything else.
 */
export function unlistedWindow(
  variable: { type: string; options?: string[] },
  value: string | undefined,
): string | null {
  if (
    value === undefined ||
    variable.type !== 'range' ||
    !isTimeRangeOptions(variable.options) ||
    variable.options?.includes(value)
  )
    return null;
  const match = RELATIVE.exec(value);
  const count = Number(match?.[1]);
  if (!match || count < 1) return null;
  return `${count} ${UNIT_WORDS[match[2] as RelativeUnit]}${count === 1 ? '' : 's'}`;
}

/**
 * Whether a value may be used for a variable that lists options: one of the
 * options or, on a time range variable, any trailing window (`2d`) or valid
 * absolute range. Never throws.
 */
export function isAcceptedRangeValue(
  variable: { type: string; options?: string[] },
  value: string,
): boolean {
  if (!variable.options || variable.options.includes(value)) return true;
  if (variable.type !== 'range' || !isTimeRangeOptions(variable.options))
    return false;
  if (unlistedWindow(variable, value)) return true;
  // A range written right but wrong (a future or nonexistent day) is not
  // accepted, rather than an error: callers fall back or answer for themselves.
  try {
    return parseRange(value)?.kind === 'absolute';
  } catch (error) {
    if (error instanceof HttpError) return false;
    throw error;
  }
}
