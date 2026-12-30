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
