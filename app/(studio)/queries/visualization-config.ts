import type { Builder } from '@/lib/viz/builder';
import type {
  Encoding,
  Options,
  VisualizationConfig,
  VisualizationType,
} from '@/lib/viz/config';
import { toBuilder } from '@/lib/viz/to-builder';
import { nestSql, splitRows, stepsToSql } from '@/lib/viz/to-sql';
import { buildSql, type Column, type Step } from '@/lib/viz/transform';

import { formatSql } from '../sql-format';
import type { ScopeColumn } from './columns';

/**
 * The chart editor's draft and the pure functions that turn a saved chart
 * into a draft, a draft into a config, and the steps into the columns they
 * produce.
 */

export type Saved = {
  id: string;
  title: string;
  type: VisualizationType;
  config: VisualizationConfig;
  updatedAt: string;
};

/** The simple form, or SQL (called Advanced). */
export type Mode = 'builder' | 'sql';

export const START_SQL = 'SELECT *\nFROM {{result}}\nLIMIT 100';

export type Draft = {
  id: string | null;
  title: string;
  type: VisualizationType;
  mode: Mode;
  builder: Builder;
  /** The filters and the window before the SQL. */
  steps: Step[];
  sql: string;
  encoding: Encoding;
  options: Options;
  /**
   * A chart saved as steps, which the editor shows as SQL. It keeps running
   * and saving as those steps until its SQL or its rows change.
   */
  stored?: {
    config: VisualizationConfig;
    /** What the editor shows for it, once the result's columns are known. */
    shown?: { steps: Step[]; sql: string };
    /** Why no SQL draws the same thing. */
    problem?: string;
  };
};

export const NUMERIC = ['integer', 'bigint', 'float', 'numeric'];

export function draftOf(saved: Saved): Draft {
  const { config } = saved;
  const { rows, rest } = splitRows(config.steps);
  const asSteps = !config.builder && (!config.sql || rest.length > 0);
  return {
    id: saved.id,
    title: saved.title,
    type: saved.type,
    mode: config.builder ? 'builder' : 'sql',
    builder: config.builder ?? { measures: [{ fn: 'count', as: 'count' }] },
    steps: config.builder ? [] : rows,
    sql: config.sql ?? START_SQL,
    encoding: config.encoding,
    options: config.options,
    ...(asSteps ? { stored: { config } } : {}),
  };
}

/** Steps as the rows and the SQL the advanced form shows. */
export function advancedOf(
  config: Pick<VisualizationConfig, 'steps' | 'sql'>,
  base: ScopeColumn[],
): { steps: Step[]; sql: string } {
  const { rows, rest } = splitRows(config.steps);
  const sql = stepsToSql(base as Column[], rest);
  return {
    steps: rows,
    sql: formatSql(config.sql ? nestSql(config.sql, sql) : sql).trimEnd(),
  };
}

/**
 * A chart saved as steps, once the columns of the stored result are known: in
 * the simple form if that says exactly the same, else as SQL.
 */
export function openStored(draft: Draft, base: ScopeColumn[]): Draft {
  const { stored } = draft;
  if (!stored || stored.shown || !base.length) return draft;
  const { config } = stored;
  const simple = toBuilder(draft.type, config, base as Column[]);
  if (simple?.builder)
    return {
      ...draft,
      mode: 'builder',
      builder: simple.builder,
      steps: [],
      stored: undefined,
    };
  try {
    const shown = advancedOf(config, base);
    return { ...draft, ...shown, stored: { config, shown } };
  } catch (error) {
    return { ...draft, stored: { config, problem: (error as Error).message } };
  }
}

export function configOf(draft: Draft): VisualizationConfig {
  const { encoding, options, stored } = draft;
  if (draft.mode === 'builder')
    return { steps: [], encoding: {}, options, builder: draft.builder };
  if (
    stored &&
    (!stored.shown ||
      (stored.shown.sql === draft.sql && stored.shown.steps === draft.steps))
  )
    return {
      steps: stored.config.steps,
      encoding,
      options,
      ...(stored.config.sql ? { sql: stored.config.sql } : {}),
    };
  // The rows are narrowed before the SQL: `{{result}}` is what they leave.
  return { steps: draft.steps, encoding, options, sql: draft.sql };
}

/**
 * The columns before each step, computed in the browser with the same code
 * the server builds SQL with. Filter values are swapped for an unset variable
 * first: only the shape matters here, and a literal would need decoding.
 */
export function scopesOf(
  base: ScopeColumn[],
  steps: Step[],
): { scopes: ScopeColumn[][]; errors: Map<number, string> } {
  const shapeOnly = steps.map((step) =>
    step.op === 'filter'
      ? { ...step, value: { var: '__shape' }, optional: true }
      : step,
  );
  const scopes: ScopeColumn[][] = [base];
  const errors = new Map<number, string>();
  for (let at = 0; at < steps.length; at += 1) {
    try {
      const built = buildSql(
        { sql: 'SELECT 1', columns: base as never },
        shapeOnly.slice(0, at + 1),
        {},
      );
      scopes.push(built.columns);
    } catch (error) {
      errors.set(
        at,
        (error as Error).message.replace(/^Step \d+ \([a-z_]+\): /, ''),
      );
      scopes.push(scopes[at]);
    }
  }
  return { scopes, errors };
}

/** Sensible axes for a new type, from the columns the steps produce. */
export function guessEncoding(
  type: VisualizationType,
  columns: ScopeColumn[],
): Encoding {
  const numbers = columns.filter((column) => NUMERIC.includes(column.type));
  const others = columns.filter(
    (column) => !NUMERIC.includes(column.type) && column.name !== 'network',
  );
  const x = others[0]?.name ?? columns[0]?.name;
  const y = numbers[0]?.name ?? columns[1]?.name;
  switch (type) {
    case 'number':
      return { y: y ? [y] : [] };
    case 'heatmap':
    case 'cohort':
      return {
        row: columns[0]?.name,
        x: columns[1]?.name,
        value: numbers.at(-1)?.name,
      };
    case 'sankey':
      return { x, row: others[1]?.name, value: numbers[0]?.name };
    case 'table':
      return {};
    default:
      return { x, y: y ? [y] : [] };
  }
}
