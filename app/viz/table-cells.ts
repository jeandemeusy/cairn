import type { Format, Options } from '@/lib/viz/config';
import { asText } from '@/lib/viz/text';

const NUMERIC_TYPES = ['integer', 'bigint', 'float', 'numeric'];

export const isNumericType = (type: string): boolean =>
  NUMERIC_TYPES.includes(type);

/**
 * The size of a value, or null when it is not a number. Numbers too large for
 * a double count as the largest one, so that they can still be compared.
 */
function magnitude(value: unknown): number | null {
  const text = asText(value).trim();
  const number = text ? Number(text) : Number.NaN;
  return Number.isNaN(number)
    ? null
    : Math.min(Math.abs(number), Number.MAX_VALUE);
}

/** 1, -1 or 0; null for an empty value or one that is not a number. */
export function signOf(value: unknown): 1 | -1 | 0 | null {
  const size = magnitude(value);
  if (size === null) return null;
  if (size === 0) return 0;
  return asText(value).trim().startsWith('-') ? -1 : 1;
}

/**
 * The largest absolute value of a column over all the rows given. An infinite
 * one is left out: it fills its own cell, and would flatten every other bar.
 */
export function barScale(rows: unknown[][], column: number): number {
  return rows.reduce<number>(
    (largest, row) =>
      /^[+-]?inf/i.test(asText(row[column]).trim())
        ? largest
        : Math.max(largest, magnitude(row[column]) ?? 0),
    0,
  );
}

/** How much of the cell a value's bar fills, from 0 (no bar) to 1. */
export function barFraction(value: unknown, scale: number): number {
  const size = magnitude(value);
  return size && scale ? Math.min(1, size / scale) : 0;
}

/**
 * Where a bar's parts are among the columns. One that is gone, not numeric or
 * the column itself is left out.
 */
export function partColumns(
  columns: { name: string; type: string }[],
  own: string,
  parts: string[] = [],
): number[] {
  return parts.flatMap((name) => {
    const at = columns.findIndex((column) => column.name === name);
    return name !== own && at >= 0 && isNumericType(columns[at].type)
      ? [at]
      : [];
  });
}

/** What a part adds to its bar: nothing unless it is a positive, finite number. */
export function partSize(value: unknown): number {
  return signOf(value) === 1 && !/^\+?inf/i.test(asText(value).trim())
    ? magnitude(value)!
    : 0;
}

/** The length of a split bar, in the unit of its parts. */
export function splitTotal(row: unknown[], parts: number[]): number {
  return Math.min(
    Number.MAX_VALUE,
    parts.reduce((total, at) => total + partSize(row[at]), 0),
  );
}

/** The longest split bar over all the rows given. */
export function splitScale(rows: unknown[][], parts: number[]): number {
  return rows.reduce<number>(
    (largest, row) => Math.max(largest, splitTotal(row, parts)),
    0,
  );
}

/**
 * How a numeric column without a format of its own is shown. A simple table
 * with a share is saved with percent as the chart's format, which is that
 * column's and would show a count of 58 as 5,800%.
 */
export function defaultFormat(options: Options): Format {
  const own = Object.values(options.formats ?? {}).includes('percent');
  return options.format && !(options.format === 'percent' && own)
    ? options.format
    : 'number';
}
