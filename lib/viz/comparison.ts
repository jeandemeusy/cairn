import type { VisualizationConfig } from './config';
import { sqlRanges, sqlVariables } from './placeholders';
import { DAY, parseRange, RELATIVE_UNITS, utcDay, type RelativeUnit } from './range';
import { asText } from './text';
import type { Step } from './transform';

/**
 * What a number tile's figure is compared with: the same chart over the window
 * just before the one shown, or a value the chart itself gives in a column.
 *
 * Running the chart again over the previous window answers both kinds of
 * figure without asking which it is: a total becomes the previous total, and
 * the latest balance becomes the balance at the end of the previous window.
 */

/** What the server found for a comparison with the previous period. */
export type Comparison =
  | { period: string; previous: unknown }
  | { period?: string; missing: string };

type RangeStep = Extract<Step, { op: 'range' }>;

export type PreviousPlan =
  | {
      steps: Step[];
      /** The range step of the chart, and the steps before it. */
      range: RangeStep;
      before: Step[];
      period: string;
      /** The window as chosen: `7d`, `500000`, `2026-01-01..2026-01-07`. */
      window: string;
    }
  | { missing: string };

const WORDS: Record<RelativeUnit, string> = {
  h: 'hour',
  d: 'day',
  w: 'week',
  m: 'month',
};

/** SQL that reads the clock itself, which no range step can move back. */
const OWN_CLOCK =
  /'(now|today|yesterday|tomorrow)'|\b(now\s*\(|current_date\b|current_timestamp\b|localtime(stamp)?\b|clock_timestamp\s*\(|statement_timestamp\s*\(|transaction_timestamp\s*\()/i;

function counted(count: number, word: string): string {
  return count === 1 ? word : `${count.toLocaleString('en')} ${word}s`;
}

/** The chart's steps with its window moved back by its own length. */
export function previousPlan(
  config: VisualizationConfig,
  vars: Record<string, string | undefined>,
): PreviousPlan {
  const ranges = config.steps.filter((step) => step.op === 'range');
  if (ranges.length !== 1)
    return {
      missing: ranges.length
        ? 'Several range steps, so no comparison'
        : 'No range step, so no comparison',
    };
  const at = config.steps.findIndex((step) => step.op === 'range');
  const range = config.steps[at] as RangeStep;
  if (
    config.sql &&
    (OWN_CLOCK.test(config.sql) ||
      sqlRanges(config.sql).length > 0 ||
      (range.window === undefined &&
        sqlVariables(config.sql).includes(range.var ?? 'range')))
  )
    return {
      missing: 'Dates set in SQL: compare with a column',
    };
  const window = asText(range.window ?? vars[range.var ?? 'range']).trim();
  const move = (moved: RangeStep) =>
    config.steps.map((step, index) => (index === at ? moved : step));
  const plan = (period: string, moved: RangeStep) => ({
    steps: move(moved),
    range,
    before: config.steps.slice(0, at),
    period,
    window,
  });
  if (/^\d+$/.test(window))
    return plan(`previous ${Number(window).toLocaleString('en')}`, {
      ...range,
      previous: true,
    });
  const parsed = parseRange(window);
  if (parsed?.kind === 'absolute') {
    const from = Date.parse(parsed.from);
    return plan(`previous ${counted(parsed.days, 'day')}`, {
      ...range,
      window: `${utcDay(new Date(from - parsed.days * DAY))}..${utcDay(new Date(from - DAY))}`,
    });
  }
  if (parsed?.kind === 'relative')
    return plan(`previous ${counted(parsed.count, WORDS[parsed.unit])}`, {
      ...range,
      previous: true,
    });
  return { missing: 'All time, so nothing to compare with' };
}

/** A stored date or time in milliseconds; one without a zone is UTC. */
function instant(value: unknown): number {
  const text = asText(value).replace(' ', 'T');
  return Date.parse(
    /^\d{4}-\d{2}-\d{2}T/.test(text) && !/(z|[+-]\d{2}(:?\d{2})?)$/i.test(text)
      ? `${text}Z`
      : text,
  );
}

/**
 * How late the stored rows may start and still count as covering the previous
 * period, as a share of the period: a query that keeps exactly two periods
 * never has a row right at its edge.
 */
const SLACK = 0.02;

/**
 * Whether stored rows starting at `earliest` cover the period before `window`,
 * which counts back from `anchor` (ignored for absolute days).
 */
export function coversPrevious(
  window: string,
  earliest: unknown,
  anchor: unknown,
  /** A date column, whose windows are whole days. */
  dates: boolean,
): boolean {
  if (earliest === null || earliest === undefined) return false;
  if (/^\d+$/.test(window)) {
    const count = Number(window);
    return Number(earliest) <= Number(anchor) - 2 * count + 1 + SLACK * count;
  }
  const range = parseRange(window);
  if (range?.kind === 'absolute') {
    const length = range.days * DAY;
    return (
      instant(earliest) <=
      Date.parse(range.from) - length + (dates ? 0 : SLACK * length)
    );
  }
  if (range?.kind !== 'relative') return false;
  const end = new Date(instant(anchor));
  const start = new Date(end);
  if (range.unit === 'm') {
    // As PostgreSQL subtracts months: the same day, or the month's last.
    const day = start.getUTCDate();
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - 2 * range.count);
    const last = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
    ).getUTCDate();
    start.setUTCDate(Math.min(day, last));
  } else
    start.setTime(
      end.getTime() -
        (2 * range.count * RELATIVE_UNITS[range.unit].hours * DAY) / 24,
    );
  const length = (end.getTime() - start.getTime()) / 2;
  if (dates) {
    // The window starts the day after the one counted back to.
    const first = Date.parse(utcDay(start)) + DAY;
    return instant(earliest) <= first;
  }
  return instant(earliest) <= start.getTime() + SLACK * length;
}
