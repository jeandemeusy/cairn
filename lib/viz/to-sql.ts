import { STORAGE_TYPE, type ColumnType } from '../query/columns';
import { segments } from '../query/scan';
import type { Builder, BuilderFilter } from './builder';
import { asText } from './text';
import {
  autoUnit,
  buildSql,
  niceSize,
  rangeCount,
  rangeInterval,
  type Column,
  type Measure,
  type Step,
} from './transform';
import { parseRange } from './range';

/**
 * Writes transform steps as SQL a person can read and go on from.
 *
 * `buildSql` (transform.ts) is what runs: one CTE per step, values bound. This
 * is what an editor sees when a chart moves to SQL: clauses share a SELECT
 * where they can, and variables stay `{{name}}`. The filters and the window a
 * chart starts with are not written out: they stay fields of the form
 * (`splitRows`), since a dashboard's range (`7d`, `all`, two dates) has no
 * plain SQL equivalent.
 */

type Filter = Extract<Step, { op: 'filter' }>;
type Range = Extract<Step, { op: 'range' }>;

/** The filters and the one window a chart starts with, and what follows them. */
export function splitRows(steps: Step[]): {
  rows: Array<Filter | Range>;
  rest: Step[];
} {
  const rows: Array<Filter | Range> = [];
  let ranged = false;
  for (const step of steps) {
    if (step.op === 'filter') rows.push(step);
    else if (step.op === 'range' && !ranged) {
      ranged = true;
      rows.push(step);
    } else break;
  }
  return { rows, rest: steps.slice(rows.length) };
}

/** A filter step as the form's own filter. */
export function filterField({
  column,
  operator,
  value,
  optional,
}: Filter): BuilderFilter {
  return {
    column,
    operator,
    ...(value ? { value } : {}),
    ...(optional ? { optional } : {}),
  };
}

/** Leading filters and window as the form's fields. */
export function fieldsOf(steps: Step[]): {
  filters: BuilderFilter[];
  window: Builder['window'];
} {
  const { rows } = splitRows(steps);
  const range = rows.find((step): step is Range => step.op === 'range');
  return {
    filters: rows
      .filter((step): step is Filter => step.op === 'filter')
      .map(filterField),
    window: range && {
      column: range.column,
      ...(range.window !== undefined ? { fixed: range.window } : {}),
      ...(range.var ? { var: range.var } : {}),
      ...(range.anchorColumn ? { anchor: range.anchorColumn } : {}),
    },
  };
}

/** The fields back as steps, over the steps they came from. */
export function rowSteps(
  { filters, window }: ReturnType<typeof fieldsOf>,
  before: Step[],
): Step[] {
  const out: Step[] = filters.map((filter) => ({ op: 'filter', ...filter }));
  if (!window) return out;
  const at = before.findIndex((step) => step.op === 'range');
  const old = before[at] as Range | undefined;
  const anchor = old ? old.anchor : 'now';
  out.splice(at < 0 ? out.length : at, 0, {
    op: 'range',
    column: window.column,
    ...(anchor ? { anchor } : {}),
    ...(window.anchor ? { anchorColumn: window.anchor } : {}),
    ...(window.fixed !== undefined
      ? { window: window.fixed }
      : { var: window.var ?? 'range' }),
  });
  return out;
}

/** A step SQL cannot say the same way; the message is for the editor. */
export class Untranslatable extends Error {}

/** Reserved in PostgreSQL, so quoted as a column name. */
const RESERVED = new Set(
  `all analyse analyze and any array as asc asymmetric authorization binary both
   case cast check collate collation column concurrently constraint create cross
   current_catalog current_date current_role current_schema current_time
   current_timestamp current_user default deferrable desc distinct do else end
   except false fetch for foreign freeze from full grant group having ilike in
   initially inner intersect into is isnull join lateral leading left like limit
   localtime localtimestamp natural not notnull null offset on only or order
   outer overlaps placing primary references returning right select session_user
   similar some symmetric system_user table tablesample then to trailing true
   union unique user using variadic verbose when where window with`.split(
    /\s+/,
  ),
);

function ident(name: string): string {
  return /^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name)
    ? name
    : `"${name.replaceAll('"', '""')}"`;
}

const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
const NUMERIC: string[] = ['integer', 'bigint', 'float', 'numeric'];
const TEMPORAL: string[] = ['date', 'timestamp', 'timestamptz'];

function literal(value: unknown, type: ColumnType): string {
  const raw = asText(value).trim();
  if (type === 'bytes') {
    if (!/^0x([0-9a-f]{2})*$/i.test(raw))
      throw new Untranslatable(`${raw} is not 0x-prefixed hex`);
    return `decode(${text(raw.slice(2).toLowerCase())}, 'hex')`;
  }
  if (NUMERIC.includes(type) && /^-?\d+(\.\d+)?$/.test(raw))
    return type === 'float' ? `${text(raw)}::float8` : raw;
  if (type === 'text') return text(asText(value));
  return `${text(raw)}::${STORAGE_TYPE[type]}`;
}

/** One SELECT being written. */
type Select = {
  from: string;
  /** Null for every column of `from`. */
  columns: string[] | null;
  /** Computed beside the columns, by name. */
  extra: Map<string, { sql: string; windowed: boolean }>;
  where: string[];
  group: string[];
  limit: number | null;
};

/**
 * The SQL for `steps` over `{{result}}`, whose columns are `base`. Throws
 * `Untranslatable` for a step that has no equivalent, and the errors of
 * `buildSql` for steps that do not run at all.
 */
export function stepsToSql(base: Column[], steps: Step[]): string {
  // The columns before each step, tracked by the code that runs them.
  const shape = steps.map((step) =>
    step.op === 'filter'
      ? { ...step, value: { var: '__shape' }, optional: true }
      : step,
  );
  const scopeAt = (count: number) =>
    buildSql({ sql: 'SELECT 1', columns: base }, shape.slice(0, count), {})
      .columns;

  const ctes: Array<{ name: string; sql: string }> = [];
  const start = (from: string): Select => ({
    from,
    columns: null,
    extra: new Map(),
    where: [],
    group: [],
    limit: null,
  });
  let select = start('{{result}}');
  let order: Array<{ column: string; desc?: boolean }> = [];

  const write = (scope: Column[]) => {
    const live = order.filter((entry) =>
      scope.some((column) => column.name === entry.column),
    );
    const list = [
      ...(select.columns ?? ['*']),
      ...[...select.extra].map(([name, { sql }]) => `${sql} AS ${ident(name)}`),
    ];
    return { live, list };
  };
  const render = (scope: Column[], last: boolean) => {
    const { live, list } = write(scope);
    return [
      `SELECT ${list.join(', ')}`,
      `FROM ${select.from}`,
      select.where.length ? `WHERE ${select.where.join(' AND ')}` : '',
      select.group.length ? `GROUP BY ${select.group.join(', ')}` : '',
      live.length && (last || select.limit !== null)
        ? `ORDER BY ${live
            .map(
              (entry) =>
                `${ident(entry.column)}${entry.desc ? ' DESC NULLS LAST' : ''}`,
            )
            .join(', ')}`
        : '',
      select.limit !== null ? `LIMIT ${select.limit}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  };
  const taken = new Set(base.map((column) => column.name));
  /** Closes the SELECT as a CTE and starts one over it. */
  const next = (name: string, scope: Column[]) => {
    let unique = name;
    for (let n = 2; taken.has(unique); n += 1) unique = `${name}_${n}`;
    taken.add(unique);
    ctes.push({ name: unique, sql: render(scope, false) });
    select = start(unique);
    return unique;
  };
  const untouched = () =>
    !select.columns &&
    !select.extra.size &&
    !select.where.length &&
    select.limit === null;

  steps.forEach((step, index) => {
    const scope = scopeAt(index);
    const column = (name: string) => {
      const found = scope.find((entry) => entry.name === name);
      if (!found) throw new Untranslatable(`Unknown column ${name}`);
      return found;
    };
    const reads = (names: string[]) => names.some((n) => select.extra.has(n));
    /** Rows can only be computed on before they are grouped or cut. */
    const settle = (name: string, names: string[]) => {
      if (select.columns || select.limit !== null || reads(names))
        next(name, scope);
    };
    /** A relation holding the rows so far, to read more than once. */
    const relation = (name: string) =>
      untouched() && select.from !== '{{result}}'
        ? select.from
        : next(name, scope);

    switch (step.op) {
      case 'filter': {
        if (select.columns || select.extra.size || select.limit !== null)
          next(select.columns ? 'grouped' : 'computed', scope);
        const condition = filterSql(step, column(step.column));
        if (condition) select.where.push(condition);
        return;
      }
      case 'range': {
        const condition = rangeSql(step, column(step.column), () =>
          relation('rows'),
        );
        if (!condition) return;
        if (select.columns || select.extra.size || select.limit !== null)
          next(select.columns ? 'grouped' : 'computed', scope);
        select.where.push(...condition);
        return;
      }
      case 'bucket': {
        settle(select.columns ? 'grouped' : 'computed', [step.column]);
        select.extra.set(step.as, {
          sql: bucketSql(step, column(step.column)),
          windowed: false,
        });
        return;
      }
      case 'compute': {
        const names = [
          step.left,
          ...(typeof step.right === 'string' ? [step.right] : []),
        ];
        settle(select.columns ? 'grouped' : 'computed', names);
        select.extra.set(step.as, { sql: computeSql(step), windowed: false });
        return;
      }
      case 'window': {
        const names = [
          ...(step.partitionBy ?? []),
          ...(step.orderBy ?? []).map((entry) => entry.column),
          ...(step.column ? [step.column] : []),
        ];
        settle(select.columns ? 'grouped' : 'computed', names);
        select.extra.set(step.as, { sql: windowSql(step), windowed: true });
        return;
      }
      case 'aggregate': {
        const windowed = [...select.extra.values()].some((e) => e.windowed);
        const measured = step.measures.flatMap((m) => m.columns ?? []);
        if (
          select.columns ||
          select.limit !== null ||
          windowed ||
          reads(measured)
        )
          next(select.columns ? 'grouped' : 'computed', scope);
        const keys = step.groupBy.map((name) => {
          const extra = select.extra.get(name);
          return extra ? `${extra.sql} AS ${ident(name)}` : ident(name);
        });
        select.columns = [
          ...keys,
          ...step.measures.map((m) => `${measureSql(m)} AS ${ident(m.as)}`),
        ];
        // By position, as a name could also mean a column of the rows.
        select.group = keys.map((_, at) => String(at + 1));
        select.extra = new Map();
        order = [];
        return;
      }
      case 'rolling': {
        const from = relation('rows');
        const t = ident(step.time);
        const keys = (step.groupBy ?? []).map(ident);
        const days = step.fill
          ? `SELECT ${keys.length ? 'g.*, ' : ''}d::date AS ${t} FROM generate_series((SELECT min(${t}) FROM ${from}), (SELECT max(${t}) FROM ${from}), interval '1 day') AS d${
              keys.length
                ? ` CROSS JOIN (SELECT DISTINCT ${keys.join(', ')} FROM ${from}) AS g`
                : ''
            }`
          : `SELECT DISTINCT ${[...keys, t].join(', ')} FROM ${from}`;
        const by = [...keys, t].map((key) => `a.${key}`);
        select.from = `(${days}) AS a LEFT JOIN ${from} AS s ON s.${t} > a.${t} - ${Number(step.days)} AND s.${t} <= a.${t}${keys
          .map((key) => ` AND s.${key} IS NOT DISTINCT FROM a.${key}`)
          .join('')}`;
        select.columns = [
          ...by,
          ...step.measures.map(
            (m) => `${measureSql(m, 's.')} AS ${ident(m.as)}`,
          ),
        ];
        select.group = by.map((_, at) => String(at + 1));
        order = [];
        return;
      }
      case 'top': {
        const from = relation('grouped');
        const picked = column(step.column);
        const c = ident(step.column);
        const summed = [...new Set([...step.sum, step.by])];
        const keep = scope
          .map((entry) => entry.name)
          .filter((name) => name !== step.column && !summed.includes(name));
        const label =
          picked.type === 'bytes'
            ? `'0x' || encode(${c}, 'hex')`
            : picked.type === 'text'
              ? c
              : `${c}::text`;
        select.columns = [
          `CASE WHEN ${c} IN (SELECT ${c} FROM ${from} GROUP BY ${c} ORDER BY sum(${ident(step.by)}) DESC NULLS LAST LIMIT ${Number(step.n)}) THEN ${label} ELSE ${text(step.others ?? 'Others')} END AS ${c}`,
          ...keep.map(ident),
          ...summed.map((name) => `sum(${ident(name)}) AS ${ident(name)}`),
        ];
        select.group = [c, ...keep].map((_, at) => String(at + 1));
        order = [];
        return;
      }
      case 'sort':
        if (select.limit !== null) next('kept', scope);
        order = step.by;
        return;
      case 'limit':
        if (select.limit !== null) next('kept', scope);
        select.limit = Number(step.n);
        return;
    }
  });

  const scope = scopeAt(steps.length);
  const body = render(scope, true);
  return ctes.length
    ? `WITH ${ctes.map((cte) => `${cte.name} AS (\n${cte.sql}\n)`).join(',\n')}\n${body}`
    : body;
}

function filterSql(step: Filter, column: Column): string | null {
  const c = ident(column.name);
  if (step.operator === 'is_null') return `${c} IS NULL`;
  if (step.operator === 'not_null') return `${c} IS NOT NULL`;
  const hex = column.type === 'bytes';
  const searched = hex
    ? `'0x' || encode(${c}, 'hex')`
    : column.type === 'text'
      ? c
      : `${c}::text`;
  const cast = STORAGE_TYPE[column.type];
  if (step.value && 'var' in step.value) {
    // An unset variable is null, and compares with nothing.
    const value = `NULLIF({{${step.value.var}}}, '')`;
    const typed = hex
      ? `decode(substr(lower(${value}), 3), 'hex')`
      : column.type === 'text'
        ? value
        : `${value}::${cast}`;
    if (step.operator === 'in' && hex)
      throw new Untranslatable('a list variable over a bytes column');
    const condition =
      step.operator === 'contains'
        ? `${searched} ILIKE '%' || ${value} || '%'`
        : step.operator === 'in'
          ? `${c} = ANY (regexp_split_to_array(trim(${value}), '\\s*,\\s*')::${cast}[])`
          : `${c} ${step.operator === '!=' ? '<>' : step.operator} ${typed}`;
    return step.optional ? `(${value} IS NULL OR ${condition})` : condition;
  }
  const raw = step.value?.literal ?? null;
  if (raw === null || raw === '') return step.optional ? null : 'FALSE';
  if (step.operator === 'contains')
    return `${searched} ILIKE ${text(`%${asText(raw)}%`)}`;
  if (step.operator === 'in') {
    const list = (Array.isArray(raw) ? raw : asText(raw).split(','))
      .map((entry: unknown) => asText(entry).trim())
      .filter(Boolean)
      .map((entry: string) => literal(entry, column.type));
    return list.length ? `${c} IN (${list.join(', ')})` : 'FALSE';
  }
  return `${c} ${step.operator === '!=' ? '<>' : step.operator} ${literal(raw, column.type)}`;
}

function rangeSql(
  step: Range,
  column: Column,
  relation: () => string,
): string[] | null {
  const c = ident(column.name);
  if (step.window === undefined) {
    if (column.type !== 'date' || step.anchor !== 'now')
      throw new Untranslatable(
        `the dashboard's range on ${column.name}, after other steps`,
      );
    const name = step.var ?? 'range';
    return [`${c} >= {{${name}.first_day}}`, `${c} <= {{${name}.last_day}}`];
  }
  if (!TEMPORAL.includes(column.type)) {
    const count = rangeCount(step.window);
    if (count === null) return null;
    const end = step.anchorColumn
      ? ident(step.anchorColumn)
      : `(SELECT max(${c}) FROM ${relation()})`;
    return [`${c} > ${end} - ${count}`];
  }
  const range = parseRange(step.window);
  if (range?.kind === 'absolute')
    throw new Untranslatable(`two fixed dates on ${column.name}`);
  const interval = rangeInterval(step.window);
  if (!interval) return null;
  const end =
    step.anchor === 'now'
      ? column.type === 'date'
        ? 'current_date'
        : 'now()'
      : `(SELECT max(${c}) FROM ${relation()})`;
  const from = `${end} - interval '${interval}'`;
  return [column.type === 'date' ? `${c} > (${from})::date` : `${c} > ${from}`];
}

function bucketSql(
  step: Extract<Step, { op: 'bucket' }>,
  column: Column,
): string {
  const c = ident(column.name);
  if (NUMERIC.includes(column.type)) {
    let width: number;
    if (step.size !== undefined) width = Number(step.size);
    else {
      const count = step.window === undefined ? null : rangeCount(step.window);
      if (count === null)
        throw new Untranslatable(`automatic bins of ${column.name}`);
      width = niceSize(count / 40);
    }
    const whole = column.type === 'integer' || column.type === 'bigint';
    return `(floor(${c}::numeric / ${width}) * ${width})${whole ? '::bigint' : ''}`;
  }
  const time = column.type === 'date' ? `${c}::timestamp` : c;
  switch (step.unit) {
    case 'auto': {
      // A time keeps its hours, which a short range buckets by.
      const cast = column.type === 'date' ? '::date' : '';
      if (step.window === undefined)
        return `date_trunc({{${step.var ?? 'range'}.unit}}, ${time})${cast}`;
      const unit = autoUnit(step.window);
      return `date_trunc('${unit}', ${time})${unit === 'hour' ? cast : '::date'}`;
    }
    case 'hour':
      return `date_trunc('hour', ${time})`;
    case 'hour_of_day':
      return `extract(hour FROM ${time})::integer`;
    case 'day_of_week':
      return `extract(isodow FROM ${time})::integer`;
    default:
      return `date_trunc('${step.unit}', ${time})::date`;
  }
}

function computeSql(step: Extract<Step, { op: 'compute' }>): string {
  const l = ident(step.left);
  const r =
    typeof step.right === 'string'
      ? ident(step.right)
      : String(Number(step.right.literal));
  switch (step.operator) {
    case '/':
      if (typeof step.right === 'string')
        return `${l}::numeric / NULLIF(${r}::numeric, 0)`;
      return Number(r) ? `${l}::numeric / ${r}` : 'NULL::numeric';
    case 'days_between':
      return `${l}::date - ${r}::date`;
    case 'months_between':
      return `((extract(year FROM ${l}) - extract(year FROM ${r})) * 12 + extract(month FROM ${l}) - extract(month FROM ${r}))::integer`;
    default:
      return `${l}::numeric ${step.operator} ${typeof step.right === 'string' ? `${r}::numeric` : `(${r})`}`;
  }
}

function windowSql(step: Extract<Step, { op: 'window' }>): string {
  const partition = (step.partitionBy ?? []).map(ident);
  const order = (step.orderBy ?? []).map(
    (entry) => `${ident(entry.column)}${entry.desc ? ' DESC' : ''}`,
  );
  const over = [
    partition.length ? `PARTITION BY ${partition.join(', ')}` : '',
    order.length ? `ORDER BY ${order.join(', ')}` : '',
    order.length && ['min', 'max', 'first_value'].includes(step.fn)
      ? 'ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING'
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  const call =
    step.fn === 'row_number' || step.fn === 'rank'
      ? `${step.fn}()`
      : step.fn === 'count'
        ? 'count(*)'
        : `${step.fn}(${ident(step.column ?? '')})`;
  return `${call} OVER (${over})`;
}

function measureSql(measure: Measure, prefix = ''): string {
  const columns = (measure.columns ?? []).map((n) => `${prefix}${ident(n)}`);
  const list = columns.length > 1 ? `(${columns.join(', ')})` : columns[0];
  if (measure.fn === 'count') return `count(${list ?? '*'})`;
  if (measure.fn === 'count_distinct') return `count(DISTINCT ${list})`;
  return `${measure.fn}(${list})`;
}

/** `sql` reading the rows `inner` leaves wherever it read `{{result}}`. */
export function nestSql(sql: string, inner: string): string {
  return segments(sql)
    .map((segment) =>
      segment.code
        ? segment.text.replace(/\{\{\s*result\s*\}\}/g, () => `(\n${inner}\n)`)
        : segment.text,
    )
    .join('');
}
