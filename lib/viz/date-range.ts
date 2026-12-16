import { badRequest } from '../api/errors';

/** `2026-01-31..2026-02-15`, or `2026-01-31..` for "since", always UTC days. */
const FORM = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})?$/;
const DAY = 86_400_000;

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

function dayNumber(text: string, label: string): number {
  const time = Date.parse(`${text}T00:00:00Z`);
  // Date.parse rolls 2026-02-31 over to March, so compare the round trip.
  if (text < '0001-01-01')
    throw badRequest(`Range ${label} ${text} is before year 1`);
  if (!Number.isFinite(time) || utcDay(new Date(time)) !== text)
    throw badRequest(`Range ${label} ${text} is not a real date`);
  return time / DAY;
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
  const match = FORM.exec(value.trim());
  if (!match) return null;
  const today = utcDay(now);
  const from = match[1];
  const to = match[2] ?? today;
  const start = dayNumber(from, 'start');
  const end = dayNumber(to, 'end');
  if (from > today) throw badRequest(`Range start ${from} is in the future`);
  if (to > today) throw badRequest(`Range end ${to} is in the future`);
  if (start > end)
    throw badRequest(`Range start ${from} is after its end ${to}`);
  return { from, to, days: end - start + 1 };
}
