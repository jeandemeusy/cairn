import type { Comparison } from '@/lib/viz/comparison';
import type { Encoding, Options } from '@/lib/viz/config';

import { formatValue, toNumber } from '../format';
import { index, type Column } from './columns';

export type ComparisonLine = {
  /** "+4.0% vs previous 7 days", or why there is no such figure. */
  text: string;
  /** What the figure was, for the tooltip. */
  title: string;
  /** Good or bad news as the chart defines it; neutral when it doesn't. */
  tone: 'good' | 'bad' | 'neutral';
};

const ONE = new Intl.NumberFormat('en', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const WHOLE = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

/** A signed amount of percent or points; a tiny one never reads as zero. */
function signed(value: number, unit: string): string {
  const sign = value > 0 ? '+' : '−';
  const size = Math.abs(value);
  if (size < 0.05) return `${sign}<0.1${unit}`;
  return `${sign}${size >= 999.5 ? WHOLE.format(size) : ONE.format(size)}${unit}`;
}

/** The line under a number tile saying how its figure moved, if it has one. */
export function comparisonLine(
  encoding: Encoding,
  options: Options,
  columns: Column[],
  rows: unknown[][],
  comparison: Comparison | undefined,
): ComparisonLine | null {
  const { compare } = options;
  const row = rows[0];
  if (!compare || !row) return null;
  // Short, to fit a narrow tile; the tooltip has room for the rest.
  const none = (text: string, title = text): ComparisonLine => ({
    text,
    title,
    tone: 'neutral',
  });
  let previous: unknown;
  let against: string;
  if (compare.with === 'column') {
    const at = index(columns, compare.column);
    if (at < 0) return none(`No column “${compare.column}” to compare with`);
    previous = row[at];
    against = compare.label ?? 'previous value';
  } else {
    // Still loading, or data from before the comparison was turned on.
    if (!comparison) return null;
    if ('missing' in comparison)
      return none(
        comparison.missing,
        comparison.period &&
          `The stored rows do not cover the whole ${comparison.period}`,
      );
    previous = comparison.previous;
    against = comparison.period;
  }
  const at = index(columns, encoding.y?.[0] ?? columns[0]?.name);
  const now = at < 0 ? null : toNumber(row[at]);
  if (now === null) return null;
  const then = toNumber(previous);
  if (then === null) return none(`No value for the ${against}`);
  const title = `${against[0].toUpperCase()}${against.slice(1)}: ${formatValue(previous, options.format)}`;
  if (now === then)
    return { text: `No change vs ${against}`, title, tone: 'neutral' };
  const tone = !compare.better
    ? 'neutral'
    : now > then === (compare.better === 'up')
      ? 'good'
      : 'bad';
  // A share moves by points: from 10% to 15% is +5 points, not +50%.
  if (options.format === 'percent')
    return {
      text: `${signed((now - then) * 100, ' pts')} vs ${against}`,
      title,
      tone,
    };
  if (then === 0)
    return none(
      `${against[0].toUpperCase()}${against.slice(1)}: 0`,
      'There is no percentage of change from 0',
    );
  return {
    text: `${signed(((now - then) / Math.abs(then)) * 100, '%')} vs ${against}`,
    title,
    tone,
  };
}
