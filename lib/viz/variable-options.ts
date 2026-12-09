import 'server-only';

import type { Audience } from '../auth/audience';
import { readResult } from '../query/results';
import { canRead, getQuery } from '../query/store';
import type { NetworkConfig } from '../networks';
import type { VariableSource } from './store';

/** At most this many choices are offered; the viewer can still type any value. */
export const MAX_VARIABLE_OPTIONS = 500;

export type VariableOption = { value: string; label?: string };

export type VariableOptions = {
  options: VariableOption[];
  /** More distinct values are stored than are offered. */
  truncated: boolean;
  max: number;
};

function textOf(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'object') return JSON.stringify(cell);
  return String(cell as string | number | boolean | bigint);
}

/**
 * Picks the distinct values (and their names) out of stored rows, in stored
 * order. Empty values are skipped. A column that is not there yields nothing.
 */
export function optionsFromRows(
  columns: Array<{ name: string }>,
  rows: unknown[][],
  source: Pick<VariableSource, 'value' | 'label'>,
  max = MAX_VARIABLE_OPTIONS,
): VariableOptions {
  const valueAt = columns.findIndex((column) => column.name === source.value);
  const labelAt = source.label
    ? columns.findIndex((column) => column.name === source.label)
    : -1;
  const options: VariableOption[] = [];
  let truncated = false;
  if (valueAt >= 0) {
    const seen = new Set<string>();
    for (const row of rows) {
      const value = textOf(row[valueAt]);
      if (!value || seen.has(value)) continue;
      if (options.length >= max) {
        truncated = true;
        break;
      }
      seen.add(value);
      const name = labelAt >= 0 ? textOf(row[labelAt]) : '';
      options.push(name && name !== value ? { value, label: name } : { value });
    }
  }
  return { options, truncated, max };
}

/**
 * The choices of a text variable that takes them from a query: read from the
 * query's stored result, never by running it. A query that is missing, not
 * readable by this reader or without a result yet offers no choices.
 */
export async function variableOptions(
  source: VariableSource,
  targets: NetworkConfig[],
  audience: Audience,
): Promise<VariableOptions> {
  const empty = { options: [], truncated: false, max: MAX_VARIABLE_OPTIONS };
  const query = await getQuery(source.query);
  if (!query || !canRead(query, audience) || !targets.length) return empty;
  // One more row than offered tells whether the list was cut; repeated values
  // can make the stored rows more than the choices, so read a margin.
  const page = await readResult({
    query,
    targets,
    supplied: {},
    limit: MAX_VARIABLE_OPTIONS * 20 + 1,
    offset: 0,
  });
  return optionsFromRows(page.columns, page.rows, source);
}
