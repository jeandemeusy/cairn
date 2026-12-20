import type { Builder } from '@/lib/viz/builder';
import type {
  Encoding,
  Options,
  VisualizationConfig,
  VisualizationType,
} from '@/lib/viz/config';
import { buildSql, type Step } from '@/lib/viz/transform';

import type { ScopeColumn } from './step-editor';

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

export type Mode = 'builder' | 'steps' | 'sql';

export type Draft = {
  id: string | null;
  title: string;
  type: VisualizationType;
  mode: Mode;
  builder: Builder;
  steps: Step[];
  sql: string;
  encoding: Encoding;
  options: Options;
};

export const NUMERIC = ['integer', 'bigint', 'float', 'numeric'];

export function draftOf(saved: Saved): Draft {
  return {
    id: saved.id,
    title: saved.title,
    type: saved.type,
    mode: saved.config.sql ? 'sql' : saved.config.builder ? 'builder' : 'steps',
    builder: saved.config.builder ?? {
      measures: [{ fn: 'count', as: 'count' }],
    },
    steps: saved.config.steps,
    sql: saved.config.sql ?? 'SELECT *\nFROM {{result}}\nLIMIT 100',
    encoding: saved.config.encoding,
    options: saved.config.options,
  };
}

export function configOf(draft: Draft): VisualizationConfig {
  switch (draft.mode) {
    case 'builder':
      return {
        steps: [],
        encoding: {},
        options: draft.options,
        builder: draft.builder,
      };
    case 'sql':
      // Steps run before the SQL: `{{result}}` is the rows they leave.
      return {
        steps: draft.steps,
        encoding: draft.encoding,
        options: draft.options,
        sql: draft.sql,
      };
    default:
      return {
        steps: draft.steps,
        encoding: draft.encoding,
        options: draft.options,
      };
  }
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
    case 'table':
      return {};
    default:
      return { x, y: y ? [y] : [] };
  }
}
