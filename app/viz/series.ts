import type { Encoding, Options, SeriesMark } from '@/lib/viz/config';
import { utcDay } from '@/lib/viz/range';
import { asText } from '@/lib/viz/text';

import { rampColor, type Palette } from '../chart-theme';
import { formatCategory, toNumber } from './format';

/**
 * The series of a line, area or bar chart, and how each is drawn.
 *
 * Shared by the chart and by the editor's series table, so the colour, label
 * and order the editor lists are the ones the chart draws.
 */

export type Column = { name: string; type: string };

export type DrawnSeries = {
  /** The series' own key: a split value, or a y column. Options are keyed by it. */
  key: string;
  /** The key in the pivoted data. */
  dataKey: string;
  label: string;
  color: string;
  /** Whether the colour is one picked for it rather than the default. */
  picked: boolean;
  mark: SeriesMark;
  axis: 'left' | 'right';
  /** A line drawn dashed; lines are otherwise told apart by colour only. */
  dashed: boolean;
  hidden: boolean;
  /** A running total of other series, added by `options.cumulative`. */
  cumulative?: boolean;
};

export type Pivoted = {
  data: Array<Record<string, unknown>>;
  series: DrawnSeries[];
  xType?: string;
};

function index(columns: Column[], name: string | undefined): number {
  return name ? columns.findIndex((column) => column.name === name) : -1;
}

/** A small, stable hash of a series key, for its colour slot. */
function slot(key: string, size: number): number {
  let hash = 2166136261;
  for (let at = 0; at < key.length; at++) {
    hash ^= key.charCodeAt(at);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % size;
}

/**
 * Default colours for series keys in drawing order: by position (the chart's
 * accents for one or two series, the palette ramp for more), or by name.
 */
export function defaultColors(
  keys: string[],
  palette: Palette,
  stable: boolean | undefined,
): string[] {
  if (stable) {
    return keys.map(
      (key) => palette.categorical[slot(key, palette.categorical.length)],
    );
  }
  if (keys.length === 1) return [palette.accent];
  if (keys.length === 2) return [palette.accent, palette.accent2];
  return keys.map((_, at) => rampColor(palette, at, keys.length));
}

/** `keys` with the ones `order` names moved first, in that order. */
export function ordered(keys: string[], order: string[] | undefined): string[] {
  if (!order?.length) return keys;
  const known = new Set(keys);
  const first = order.filter((key) => known.has(key));
  const named = new Set(first);
  return [...first, ...keys.filter((key) => !named.has(key))];
}

/** Every series as it will be drawn, with its options applied. */
function styleSeries(
  keys: string[],
  options: Options,
  palette: Palette,
  fallbackMark: SeriesMark,
  labelOf: (key: string) => string = (key) => key,
): DrawnSeries[] {
  const sorted = ordered(keys, options.order);
  const colors = defaultColors(sorted, palette, options.stableColors);
  return sorted.map((key, at) => {
    const style = options.series?.[key] ?? {};
    const mark = style.mark ?? fallbackMark;
    return {
      key,
      dataKey: `s:${key}`,
      label: style.label ?? labelOf(key),
      color: style.color ?? colors[at],
      picked: Boolean(style.color),
      mark,
      axis: style.axis ?? 'left',
      // Only a line can be dashed.
      dashed: mark === 'line' && Boolean(style.dashed),
      hidden: Boolean(style.hidden),
    };
  });
}

/**
 * On a date or time axis the right-most point is today, so a chart never
 * reads as if its last data point happened later than it did. When the data
 * stops earlier, an empty point for today is added: only the axis moves, the
 * data stays where it was (a line or area stops at its last value, a bar slot
 * is empty), nothing is filled or set to zero. Null when nothing was added.
 *
 * Under a custom range that ended on an earlier day (`rangeEnd`, `YYYY-MM-DD`)
 * the axis ends on that day instead, at its very end for a timestamp.
 */
export function extendToToday(
  data: Array<Record<string, unknown>>,
  xType: string | undefined,
  now: Date = new Date(),
  rangeEnd?: string,
): Record<string, unknown> | null {
  if (xType !== 'date' && xType !== 'timestamptz' && xType !== 'timestamp')
    return null;
  if (!data.length) return null;
  const times = data.map((point) => Date.parse(String(point.x)));
  if (times.some(Number.isNaN)) return null;
  const last = times[times.length - 1];
  // Only when the rows come in time order: otherwise the point lands mid-chart.
  if (last !== Math.max(...times)) return null;
  const nowDay = utcDay(now);
  const closed = rangeEnd !== undefined && rangeEnd < nowDay;
  const today = closed ? rangeEnd : nowDay;
  if (utcDay(new Date(last)) >= today) return null;
  const point = {
    x:
      xType === 'date'
        ? today
        : closed
          ? `${today}T23:59:59.999Z`
          : now.toISOString(),
  };
  data.push(point);
  return point;
}

/** Running totals are styled under this prefix, apart from the series they add up. */
const CUMULATIVE = 'cumulative:';

/**
 * Running totals over the points, written into `data` and returned as series:
 * one over all of a split's series, which share a measure, or one per y column,
 * which may not. They add up every series, hidden ones included, so the bars
 * can be hidden to leave the total alone.
 *
 * Points with a date or time, or on a linear axis, add up in x order whatever
 * order the rows come in; others in the order they are drawn.
 */
function addCumulative(
  data: Array<Record<string, unknown>>,
  sources: DrawnSeries[],
  split: boolean,
  xType: string | undefined,
  options: Options,
  palette: Palette,
): DrawnSeries[] {
  const temporal =
    xType === 'date' || xType === 'timestamptz' || xType === 'timestamp';
  const points =
    temporal || options.xAxis?.linear
      ? inOrder(data, (point) =>
          temporal ? Date.parse(String(point.x)) : (toNumber(point.x) ?? NaN),
        )
      : data;
  const groups = split
    ? [{ key: CUMULATIVE, label: 'Cumulative', of: sources }]
    : sources.map((entry) => ({
        key: `${CUMULATIVE}${entry.key}`,
        label:
          sources.length === 1 ? 'Cumulative' : `${entry.label} (cumulative)`,
        of: [entry],
      }));
  const colors = [palette.seriesTotal, palette.accent3, ...palette.categorical];
  return groups.map(({ key, label, of }, at) => {
    const dataKey = `c:${key}`;
    let sum: number | null = null;
    for (const point of points) {
      for (const entry of of) {
        const value = toNumber(point[entry.dataKey]);
        if (value !== null) sum = (sum ?? 0) + value;
      }
      point[dataKey] = sum;
    }
    const style = options.series?.[key] ?? {};
    const mark = style.mark ?? 'line';
    return {
      key,
      dataKey,
      label: style.label ?? label,
      color: style.color ?? colors[at % colors.length],
      picked: Boolean(style.color),
      mark,
      axis: style.axis ?? 'right',
      dashed: mark === 'line' && Boolean(style.dashed),
      hidden: Boolean(style.hidden),
      cumulative: true,
    };
  });
}

/** The points sorted by `at`, or as they are when one has no place. */
function inOrder<T>(points: T[], at: (point: T) => number): T[] {
  const placed = points.map((point) => ({ point, at: at(point) }));
  if (placed.some((entry) => Number.isNaN(entry.at))) return points;
  return placed.sort((a, b) => a.at - b.at).map((entry) => entry.point);
}

/**
 * Wide rows for recharts: one object per x value, one key per series.
 *
 * With `series` set, long rows (x, series, value) are pivoted so each distinct
 * series value becomes its own key; series are ordered by their total, largest
 * first (or in the order rows bring them, with `seriesOrder: 'rows'`), then by
 * `options.order`.
 */
export function pivot(
  columns: Column[],
  rows: unknown[][],
  encoding: Encoding,
  options: Options,
  palette: Palette,
  fallbackMark: SeriesMark,
  rangeEnd?: string,
): Pivoted | string {
  const xAt = index(columns, encoding.x);
  if (xAt < 0)
    return `Choose an x column${encoding.x ? `; "${encoding.x}" is not in the result` : ''}.`;
  const ys = (encoding.y ?? []).map((name) => ({
    name,
    at: index(columns, name),
  }));
  if (!ys.length) return 'Choose at least one y column.';
  const missing = ys.find((entry) => entry.at < 0);
  if (missing) return `"${missing.name}" is not in the result.`;
  const xType = columns[xAt].type;

  const seriesAt = index(columns, encoding.series);
  if (encoding.series && seriesAt < 0)
    return `"${encoding.series}" is not in the result.`;

  const byX = new Map<string, Record<string, unknown>>();
  const totals = new Map<string, number>();
  for (const row of rows) {
    const x = String(row[xAt] as string);
    const point = byX.get(x) ?? { x: row[xAt] };
    byX.set(x, point);
    if (seriesAt >= 0) {
      const key = asText(row[seriesAt] ?? 'null');
      const value = toNumber(row[ys[0].at]) ?? 0;
      point[`s:${key}`] =
        ((point[`s:${key}`] as number | undefined) ?? 0) + value;
      totals.set(key, (totals.get(key) ?? 0) + value);
    } else {
      for (const y of ys) point[`s:${y.name}`] = toNumber(row[y.at]);
    }
  }
  const keys =
    seriesAt >= 0
      ? options.seriesOrder === 'rows'
        ? [...totals.keys()]
        : [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([key]) => key)
      : ys.map((y) => y.name);
  const data = [...byX.values()];
  let series = styleSeries(keys, options, palette, fallbackMark, (key) =>
    seriesAt >= 0 ? formatCategory(key) : key,
  );
  // Shares of each point have no running total. Before the axis is extended to
  // today: a total stops where its data does.
  if (options.cumulative && !options.normalize && series.length) {
    series = [
      ...series,
      ...addCumulative(data, series, seriesAt >= 0, xType, options, palette),
    ];
    const byKey = new Map(series.map((entry) => [entry.key, entry]));
    series = ordered([...byKey.keys()], options.order).map((key) =>
      byKey.get(key)!,
    );
  }
  if (!options.xAxis?.reverse) extendToToday(data, xType, new Date(), rangeEnd);
  return {
    data,
    series,
    xType,
  };
}

/**
 * The series a chart of this type draws from these rows, styled: for the
 * editor's series table. A share chart's series are its labels.
 */
export function seriesOf(
  type: string,
  encoding: Encoding,
  options: Options,
  columns: Column[],
  rows: unknown[][],
  palette: Palette,
): DrawnSeries[] {
  if (type === 'line' || type === 'area' || type === 'bar') {
    const shaped = pivot(columns, rows, encoding, options, palette, type);
    return typeof shaped === 'string' ? [] : shaped.series;
  }
  if (type === 'share' || type === 'pie')
    return shareSeries(columns, rows, encoding, options, palette);
  return [];
}

/** A share chart's labels, largest first, as series. */
export function shareSeries(
  columns: Column[],
  rows: unknown[][],
  encoding: Encoding,
  options: Options,
  palette: Palette,
): DrawnSeries[] {
  const xAt = index(columns, encoding.x);
  const yAt = index(columns, encoding.y?.[0] ?? encoding.value);
  if (xAt < 0 || yAt < 0) return [];
  const totals = new Map<string, number>();
  for (const row of rows) {
    const key = asText(row[xAt] ?? 'null');
    totals.set(key, (totals.get(key) ?? 0) + (toNumber(row[yAt]) ?? 0));
  }
  const keys = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key]) => key);
  // Shares are always largest first: `order` does not apply.
  return styleSeries(
    keys,
    { ...options, order: undefined },
    palette,
    'bar',
    (key) => formatCategory(key, columns[xAt].type),
  );
}
