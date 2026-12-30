import type { Options } from '@/lib/viz/config';

import { tipValue } from './chart-format';
import { formatCategory, formatValue } from './format';
import type { DrawnSeries } from './series';

/**
 * A chart's rows as a table, for readers who cannot see the chart: the same
 * points the chart draws, formatted as its tooltip formats them, and a
 * description of the chart for assistive technology.
 */

/** Rows past this are left out of the table, with a line saying so. */
export const TABLE_ROWS = 200;

export type ChartTable = {
  /** The header of the first column. */
  corner: string;
  columns: string[];
  rows: Array<{ head: string; cells: string[] }>;
  /** Says how many rows there are when not all are listed. */
  note: string | null;
};

const MISSING = '–';

/** "Showing the first 200 of 1,234 rows", or null when every row is listed. */
export function cappedNote(total: number, shown: number): string | null {
  return total > shown
    ? `Showing the first ${shown.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} rows`
    : null;
}

/**
 * The series a chart shows: not hidden by its options, nor switched off from
 * the legend. The drawing, the table and the description all list these.
 */
export function visibleSeries(
  series: DrawnSeries[],
  off: ReadonlySet<string>,
): DrawnSeries[] {
  return series.filter((entry) => !entry.hidden && !off.has(entry.key));
}

/** The points of a cartesian chart: one row per x, one column per series. */
export function cartesianTable({
  data,
  series,
  xType,
  xFormat,
  corner,
  formatOf,
  percent,
  limit = TABLE_ROWS,
}: {
  data: Array<Record<string, unknown>>;
  series: DrawnSeries[];
  xType: string | undefined;
  xFormat?: Options['format'];
  corner: string;
  formatOf: (entry: DrawnSeries) => Options['format'];
  percent: boolean;
  limit?: number;
}): ChartTable {
  const rows = data.slice(0, limit).map((point) => ({
    head: formatCategory(point.x, xType, xFormat),
    cells: series.map((entry) => {
      const value = point[entry.dataKey];
      const number = typeof value === 'number' ? value : Number(value);
      return value === null || value === undefined || Number.isNaN(number)
        ? MISSING
        : tipValue(number, entry, formatOf, percent);
    }),
  }));
  return {
    corner,
    columns: series.map((entry) => entry.label),
    rows,
    note: cappedNote(data.length, rows.length),
  };
}

/** The slices of a pie: a label, its value and its share of the total shown. */
export function sliceTable({
  slices,
  total,
  format,
  limit = TABLE_ROWS,
}: {
  slices: Array<{ label: string; value: number }>;
  total: number;
  format: Options['format'];
  limit?: number;
}): ChartTable {
  const rows = slices.slice(0, limit).map((slice) => ({
    head: slice.label,
    cells: [
      formatValue(slice.value, format),
      formatValue(total > 0 ? slice.value / total : 0, 'percent'),
    ],
  }));
  return {
    corner: 'Slice',
    columns: ['Value', 'Share'],
    rows,
    note: cappedNote(slices.length, rows.length),
  };
}

const KINDS: Record<string, string> = {
  line: 'Line chart',
  area: 'Area chart',
  bar: 'Bar chart',
  pie: 'Pie chart',
  donut: 'Donut chart',
  sankey: 'Sankey chart',
};

/** Series named in a description before the rest are counted. */
const NAMED = 8;

/**
 * What a chart is, in a sentence: its kind and the names of its series, led by
 * its title when it has one.
 */
export function chartLabel(
  kind: string,
  names: string[],
  title?: string,
  noun = 'series',
): string {
  const what = KINDS[kind] ?? 'Chart';
  const listed = names.slice(0, NAMED).join(', ');
  const more = names.length > NAMED ? ` and ${names.length - NAMED} more` : '';
  const body =
    names.length === 0
      ? what
      : names.length === 1
        ? `${what} of ${listed}`
        : `${what} of ${names.length} ${noun}: ${listed}${more}`;
  return title ? `${title}: ${body}` : body;
}
