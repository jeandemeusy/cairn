import type { AxisOptions, Format, Options } from '@/lib/viz/config';
import { utcDay } from '@/lib/viz/range';

import { formatValue, toNumber } from './format';
import type { DrawnSeries } from './series';

/**
 * The pure side of a cartesian chart: what its tooltip lists, how its axes are
 * scaled and formatted. Kept apart from the drawing so it needs neither React
 * nor the chart library.
 */

/** Tooltip rows beyond this are summed into one "and N more" line. */
export const TOOLTIP_ROWS = 12;

export type TipEntry = { dataKey?: unknown; value?: unknown };

export type TipRow = { entry: DrawnSeries; value: number };

/**
 * The rows a tooltip lists for the series under the cursor: those with a
 * number, largest first once there are more than fit, the overflow apart.
 * Running totals are always listed, last, and never added to the others.
 */
export function tooltipRows(
  payload: TipEntry[],
  series: DrawnSeries[],
): { rows: TipRow[]; shown: TipRow[]; rest: TipRow[]; sum: number } {
  const byKey = new Map(series.map((entry) => [entry.dataKey, entry]));
  const all = payload
    .map((item) => ({
      entry: byKey.get(String(item.dataKey)),
      value: toNumber(item.value),
    }))
    .filter(
      (row): row is TipRow => row.entry !== undefined && row.value !== null,
    );
  const rows = all.filter((row) => !row.entry.cumulative);
  const running = all.filter((row) => row.entry.cumulative);
  // With many series the largest matter: list them first.
  if (rows.length > TOOLTIP_ROWS) rows.sort((a, b) => b.value - a.value);
  const shown = [...rows.slice(0, TOOLTIP_ROWS), ...running];
  const rest = rows.slice(TOOLTIP_ROWS);
  const sum = rows.reduce((acc, row) => acc + row.value, 0);
  return { rows, shown, rest, sum };
}

/** A tooltip's number: a share when normalized, else in the series' own format. */
export function tipValue(
  value: number,
  entry: DrawnSeries | undefined,
  formatOf: (entry: DrawnSeries) => Options['format'],
  percent: boolean,
): string {
  return percent
    ? formatValue(value, 'percent')
    : formatValue(value, entry ? formatOf(entry) : undefined);
}

/**
 * How the x values are written. A day alone would label every hour of a short
 * range the same, so times that share a day, or are known to be hours
 * (`hourly`), show their hour too.
 */
export function xFormatFor(
  data: Array<Record<string, unknown>>,
  xType: string | undefined,
  format: Format | undefined,
  hourly = false,
): Format | undefined {
  if (format !== 'date' || (xType !== 'timestamptz' && xType !== 'timestamp'))
    return format;
  if (hourly) return 'datetime';
  const days = new Set<string>();
  for (const { x } of data) {
    const time = new Date(typeof x === 'number' ? x : String(x));
    if (Number.isNaN(time.getTime())) continue;
    const day = utcDay(time);
    if (days.has(day)) return 'datetime';
    days.add(day);
  }
  return format;
}

export function domainOf(axis: AxisOptions | undefined, percent: boolean) {
  if (percent) return [0, 1] as [number, number];
  const low = axis?.min ?? (axis?.log || axis?.zero === false ? 'auto' : 0);
  const high = axis?.max ?? 'auto';
  return [low, high] as [number | 'auto', number | 'auto'];
}

/** How an axis's tick labels are formatted. */
export function tickFormatFor(
  options: Options,
  side: 'left' | 'right',
  percent: boolean,
) {
  if (percent && side === 'left') return 'percent' as const;
  const axis = side === 'left' ? options.yAxis : options.rightAxis;
  if (axis?.format) return axis.format;
  return options.format === 'gigabytes' || options.format === 'percent'
    ? options.format
    : 'compact';
}

/**
 * Points with a numeric x, in x order, for a linear axis; dates and times by
 * their epoch milliseconds. Left as they are when any x is not a number: the
 * axis then stays a category axis's data.
 */
export function toLinear(
  data: Array<Record<string, unknown>>,
  temporal: boolean,
) {
  const points = data.map((point) => ({
    ...point,
    x: temporal
      ? Number.isNaN(Date.parse(String(point.x)))
        ? null
        : Date.parse(String(point.x))
      : toNumber(point.x),
  }));
  if (points.some((point) => point.x === null)) return data;
  return points.sort((a, b) => (a.x as number) - (b.x as number));
}
