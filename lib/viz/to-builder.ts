import {
  dimensionName,
  type Builder,
  type BuilderFilter,
  type BuilderMeasure,
  type Dimension,
} from './builder';
import {
  finalizeConfig,
  type Options,
  type VisualizationConfig,
  type VisualizationType,
} from './config';
import { filterField } from './to-sql';
import type { Column, Step } from './transform';

/**
 * Reads steps back as the simple form, when it says exactly the same.
 *
 * Nothing here is trusted to be right: the form it guesses is compiled again,
 * and only taken if that gives the steps and axes it started from. Null means
 * the simple form cannot say it.
 */
export function toBuilder(
  type: VisualizationType,
  config: VisualizationConfig,
  columns: Column[],
): VisualizationConfig | null {
  if (config.sql || config.builder) return null;
  const builder = guess(type, config);
  if (!builder) return null;
  let compiled: VisualizationConfig;
  try {
    compiled = finalizeConfig(type, {
      steps: [],
      encoding: {},
      options: config.options,
      builder,
    });
  } catch {
    return null;
  }
  return sameSteps(compiled.steps, config.steps, columns) &&
    same(tidy(compiled.encoding), tidy(config.encoding)) &&
    sameOptions(type, compiled, config.options, columns)
    ? compiled
    : null;
}

/** Measures that are always numbers. */
const COUNTED = new Set(['count', 'count_distinct', 'sum', 'avg']);

function guess(
  type: VisualizationType,
  { steps, encoding, options }: VisualizationConfig,
): Builder | null {
  const left = [...steps];
  const take = <Op extends Step['op']>(
    op: Op,
  ): Extract<Step, { op: Op }> | undefined =>
    left[0]?.op === op
      ? (left.shift() as Extract<Step, { op: Op }>)
      : undefined;

  const builder: Builder = {};
  const filters: BuilderFilter[] = [];
  while (left[0]?.op === 'filter' || left[0]?.op === 'range') {
    const range = take('range');
    if (!range) {
      filters.push(filterField(take('filter')!));
      continue;
    }
    if (builder.window) return null;
    builder.window = {
      column: range.column,
      ...(range.window !== undefined
        ? { fixed: range.window }
        : range.var && range.var !== 'range'
          ? { var: range.var }
          : {}),
      ...(range.anchorColumn ? { anchor: range.anchorColumn } : {}),
    };
  }
  if (filters.length) builder.filters = filters;

  const buckets = new Map<string, Dimension>();
  for (let step = take('bucket'); step; step = take('bucket')) {
    const { column, unit, size, as } = step;
    const plain: Dimension =
      size !== undefined ? { column, size } : { column, unit };
    buckets.set(as, dimensionName(plain) === as ? plain : { ...plain, as });
  }
  const group = take('aggregate');
  if (group) {
    const dims = group.groupBy.map(
      (name) => buckets.get(name) ?? { column: name },
    );
    if (encoding.series) {
      const at = group.groupBy.indexOf(encoding.series);
      if (at < 0) return null;
      const [split] = dims.splice(at, 1);
      builder.split = {
        ...split,
        ...(options.seriesOrder === 'rows' ? { order: 'az' as const } : {}),
      };
    }
    builder.groups = dims;
    // A number shows its first measure and notes the second.
    const lead = [encoding.y?.[0], encoding.note].filter(Boolean) as string[];
    const place = (as: string) => (lead.includes(as) ? lead.indexOf(as) : 9);
    const measures =
      type === 'number'
        ? group.measures.toSorted((a, b) => place(a.as) - place(b.as))
        : group.measures;
    builder.measures = measures.map((measure, at): BuilderMeasure => {
      const format =
        options.formats?.[measure.as] ??
        (at === 0 || type === 'table' ? options.format : undefined) ??
        // The form gives a table its first measure's format; the others say
        // so when they are plain.
        (at > 0 && type === 'table' && COUNTED.has(measure.fn)
          ? 'number'
          : undefined);
      return { ...measure, ...(format ? { format } : {}) };
    });
  }

  const having: BuilderFilter[] = [];
  for (let step = take('filter'); step; step = take('filter'))
    having.push(filterField(step));
  if (having.length) builder.having = having;
  const top = take('top');
  if (top) {
    if (builder.split && top.column === encoding.series)
      builder.split.top = top.n;
    else
      builder.top = { n: top.n, ...(top.others ? { others: top.others } : {}) };
  }
  if (left[0]?.op === 'window' && left[0].fn === 'sum') {
    const total = take('window')!;
    const share = take('compute');
    if (!share) return null;
    builder.share = {
      of: share.left,
      ...(share.as === 'share' ? {} : { as: share.as }),
    };
    if (total.as !== share.right) return null;
  }
  const rank = take('window');
  if (rank)
    builder.rank = {
      by: rank.orderBy?.[0]?.column ?? '',
      ...(rank.as === 'rank' ? {} : { as: rank.as }),
    };
  const sort = take('sort');
  if (sort) builder.sort = sort.by;
  const limit = take('limit');
  if (limit) builder.limit = limit.n;
  return left.length ? null : builder;
}

/** Whether two values are the same, whatever order their keys are in. */
function same(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).toSorted(([a], [b]) => (a < b ? -1 : 1)),
        )
      : entry,
  );
}

const tidy = (value: object) =>
  Object.fromEntries(
    Object.entries(value).filter(
      ([, entry]) =>
        entry !== undefined && !(Array.isArray(entry) && !entry.length),
    ),
  );

function sameSteps(a: Step[], b: Step[], columns: Column[]): boolean {
  const canonical = (steps: Step[]) => {
    const at = steps.findIndex(
      (step) => step.op !== 'filter' && step.op !== 'range',
    );
    const lead = at < 0 ? steps : steps.slice(0, at);
    const range = lead.find((step) => step.op === 'range');
    // A window ending now, or at a value every row carries, keeps the same
    // rows before the filters as after; one ending at the newest row may not.
    const free =
      !range ||
      (range.op === 'range' &&
        (range.anchorColumn !== undefined ||
          (range.anchor === 'now' &&
            ['date', 'timestamp', 'timestamptz'].includes(
              columns.find((column) => column.name === range.column)?.type ??
                '',
            ))));
    const rest = steps.slice(lead.length).map((step) =>
      step.op === 'aggregate'
        ? {
            ...step,
            measures: step.measures
              .map((measure) => ({
                ...measure,
                columns: measure.columns?.length ? measure.columns : undefined,
              }))
              .toSorted((x, y) => (x.as < y.as ? -1 : 1)),
          }
        : step.op === 'sort'
          ? {
              ...step,
              by: step.by.map(({ column, desc }) => ({
                column,
                desc: Boolean(desc),
              })),
            }
          : step,
    );
    return [
      free ? lead.map((step) => stable(step)).toSorted() : lead.map(stable),
      rest,
    ];
  };
  return same(canonical(a), canonical(b));
}

function sameOptions(
  type: VisualizationType,
  compiled: VisualizationConfig,
  before: Options,
  columns: Column[],
): boolean {
  const after = { ...compiled.options };
  const was = { ...before };
  const { builder } = compiled;
  const measures = (builder?.measures ?? []).map((measure) => measure.as);
  if (type === 'table') {
    // What counts is the format each number ends up with, its own or the
    // table's; and columns in their own order need no list.
    const texts = (builder?.measures ?? [])
      .filter((measure) => !COUNTED.has(measure.fn))
      .map((measure) => measure.as);
    // A format set on a column that may not hold numbers is not the default.
    if (texts.some((name) => after.formats?.[name] !== was.formats?.[name]))
      return false;
    const groups = builder?.groups?.map((group) => group.column) ?? [];
    const shown = [
      ...columns
        .filter(
          (column) =>
            ['integer', 'bigint', 'float', 'numeric'].includes(column.type) &&
            (!measures.length || groups.includes(column.name)),
        )
        .map((column) => column.name),
      ...measures,
      ...(builder?.share ? [builder.share.as ?? 'share'] : []),
    ];
    const reads = (options: Options) =>
      shown.map(
        (name) => options.formats?.[name] ?? options.format ?? 'number',
      );
    if (!same(reads(after), reads(was))) return false;
    for (const options of [after, was]) {
      delete options.format;
      delete options.formats;
    }
    if (!was.columns && !builder?.share && !builder?.rank) delete after.columns;
  } else {
    // The first measure's own format says what the chart's format said.
    const { [measures[0] ?? '']: own, ...others } = after.formats ?? {};
    if (!was.formats?.[measures[0]] && own === was.format)
      after.formats = Object.keys(others).length ? others : undefined;
  }
  return same(tidy(after), tidy(was));
}
