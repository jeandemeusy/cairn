import { badRequest } from '../api/errors';

/** How often something is refreshed, `null` for never by itself, or undefined when absent. */
export function refreshInterval(
  input: Record<string, unknown>,
): number | null | undefined {
  if (!('refreshSeconds' in input)) return undefined;
  const value = input.refreshSeconds;
  if (value === undefined || value === null) return value;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 60 ||
    value > 7 * 86_400
  ) {
    throw badRequest(
      'refreshSeconds must be null or an integer from 60 to 604800',
    );
  }
  return value;
}

/** The shorter of two intervals, where `null` is no schedule at all. */
export function shorter(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return a ?? b;
  return Math.min(a, b);
}
