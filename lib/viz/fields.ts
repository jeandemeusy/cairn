import { badRequest } from '../api/errors';

/**
 * Checks shared by visualizations, dashboards and widgets.
 */

export const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const VAR_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function title(input: unknown, required: boolean): string | undefined {
  if (input === undefined && !required) return undefined;
  if (typeof input !== 'string' || !input.trim()) {
    throw badRequest('title is required');
  }
  return input.trim().slice(0, 200);
}

export function description(input: unknown): string | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== 'string')
    throw badRequest('description must be a string');
  return input.slice(0, 2_000);
}
