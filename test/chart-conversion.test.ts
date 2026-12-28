/**
 * Charts stored as steps, opened as the simple form or as SQL: either must
 * draw what the steps drew. The SQL is compared row for row with the steps on
 * PostgreSQL; skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import pg from 'pg';

import { adminUrl } from './support';
import {
  finalizeConfig,
  variablesOf,
  type VisualizationConfig,
  type VisualizationType,
} from '../lib/viz/config';
import type { Builder } from '../lib/viz/builder';
import {
  PLACEHOLDER,
  rangePartSql,
  sqlRanges,
  sqlVariables,
  type RangePart,
} from '../lib/viz/placeholders';
import { toBuilder } from '../lib/viz/to-builder';
import {
  fieldsOf,
  nestSql,
  rowSteps,
  splitRows,
  stepsToSql,
  Untranslatable,
} from '../lib/viz/to-sql';
import { buildSql, type Column, type Step } from '../lib/viz/transform';

const COLUMNS: Column[] = [
  { name: 'time', type: 'timestamptz' },
  { name: 'day', type: 'date' },
  { name: 'client', type: 'text' },
  { name: 'node', type: 'bytes' },
  { name: 'block', type: 'bigint' },
  { name: 'amount', type: 'numeric' },
  { name: 'ratio', type: 'float' },
  { name: 'user', type: 'text' },
];

const sum = (column: string, as: string) => ({
  fn: 'sum' as const,
  columns: [column],
  as,
});
const count = { fn: 'count' as const, as: 'count' };

const PIPELINES: Record<string, Step[]> = {
  nothing: [],
  'newest row': [
    { op: 'sort', by: [{ column: 'block', desc: true }] },
    { op: 'limit', n: 1 },
  ],
  'ratio of totals': [
    {
      op: 'aggregate',
      groupBy: [],
      measures: [sum('amount', 'amount'), sum('block', 'blocks')],
    },
    {
      op: 'compute',
      as: 'share',
      left: 'amount',
      operator: '/',
      right: 'blocks',
    },
  ],
  'by week, split, reserved name': [
    { op: 'bucket', column: 'time', unit: 'week', as: 'week' },
    {
      op: 'aggregate',
      groupBy: ['week', 'user'],
      measures: [
        sum('amount', 'amount'),
        { fn: 'count_distinct', columns: ['client', 'node'], as: 'pairs' },
      ],
    },
    { op: 'sort', by: [{ column: 'week' }, { column: 'user', desc: true }] },
  ],
  'by the range’s own unit': [
    { op: 'bucket', column: 'day', unit: 'auto', as: 'period' },
    { op: 'aggregate', groupBy: ['period'], measures: [count] },
    { op: 'sort', by: [{ column: 'period' }] },
  ],
  'groups over a threshold, ranked': [
    {
      op: 'aggregate',
      groupBy: ['client'],
      measures: [count, sum('amount', 'amount')],
    },
    { op: 'filter', column: 'amount', operator: '>', value: { literal: '20' } },
    {
      op: 'window',
      as: 'rank',
      fn: 'row_number',
      orderBy: [{ column: 'amount', desc: true }, { column: 'client' }],
    },
    { op: 'sort', by: [{ column: 'rank' }] },
  ],
  'running total with shares': [
    { op: 'aggregate', groupBy: ['day'], measures: [sum('amount', 'amount')] },
    { op: 'window', as: 'total', fn: 'sum', column: 'amount' },
    {
      op: 'window',
      as: 'running',
      fn: 'sum',
      column: 'amount',
      orderBy: [{ column: 'day' }],
    },
    {
      op: 'compute',
      as: 'share',
      left: 'running',
      operator: '/',
      right: 'total',
    },
    {
      op: 'compute',
      as: 'less',
      left: 'share',
      operator: '-',
      right: { literal: -1.5 },
    },
    { op: 'sort', by: [{ column: 'day' }] },
  ],
  'rolling, then the range': [
    {
      op: 'rolling',
      time: 'day',
      days: 7,
      fill: true,
      groupBy: ['client'],
      measures: [{ fn: 'count_distinct', columns: ['node'], as: 'nodes' }],
    },
    { op: 'range', column: 'day', var: 'range', anchor: 'now' },
    { op: 'sort', by: [{ column: 'day' }, { column: 'client' }] },
  ],
  'top nodes and the rest': [
    {
      op: 'aggregate',
      groupBy: ['node', 'day'],
      measures: [sum('amount', 'amount')],
    },
    {
      op: 'top',
      column: 'node',
      by: 'amount',
      n: 2,
      others: "O'thers",
      sum: ['amount'],
    },
    {
      op: 'sort',
      by: [
        { column: 'day' },
        { column: 'amount', desc: true },
        { column: 'node' },
      ],
    },
  ],
  cohorts: [
    {
      op: 'window',
      as: 'first',
      fn: 'min',
      column: 'day',
      partitionBy: ['client'],
    },
    {
      op: 'compute',
      as: 'age',
      left: 'day',
      operator: 'days_between',
      right: 'first',
    },
    {
      op: 'compute',
      as: 'months',
      left: 'day',
      operator: 'months_between',
      right: 'first',
    },
    {
      op: 'aggregate',
      groupBy: ['first', 'age'],
      measures: [
        { fn: 'count_distinct', columns: ['client'], as: 'clients' },
        { fn: 'max', columns: ['months'], as: 'months' },
      ],
    },
    { op: 'sort', by: [{ column: 'first' }, { column: 'age' }] },
  ],
  'filters of every kind, late': [
    { op: 'limit', n: 1000 },
    {
      op: 'filter',
      column: 'client',
      operator: 'in',
      value: { literal: 'ada, bob' },
    },
    {
      op: 'filter',
      column: 'client',
      operator: '=',
      value: { var: 'client' },
      optional: true,
    },
    {
      op: 'filter',
      column: 'node',
      operator: '!=',
      value: { literal: '0x01' },
    },
    {
      op: 'filter',
      column: 'node',
      operator: 'contains',
      value: { literal: '0' },
    },
    { op: 'filter', column: 'ratio', operator: '<=', value: { literal: 0.5 } },
    { op: 'filter', column: 'user', operator: 'not_null' },
    { op: 'aggregate', groupBy: ['client'], measures: [count] },
    { op: 'sort', by: [{ column: 'client' }] },
  ],
  'a required variable, late': [
    { op: 'aggregate', groupBy: ['client'], measures: [count] },
    { op: 'filter', column: 'client', operator: '=', value: { var: 'client' } },
  ],
  'fixed windows, late': [
    { op: 'bucket', column: 'block', unit: 'auto', size: 5, as: 'bin' },
    { op: 'range', column: 'time', window: '20d' },
    { op: 'range', column: 'block', window: '30' },
    { op: 'aggregate', groupBy: ['bin'], measures: [count] },
    { op: 'sort', by: [{ column: 'bin' }] },
  ],
  'hours and weekdays': [
    { op: 'bucket', column: 'time', unit: 'hour_of_day', as: 'hour' },
    { op: 'bucket', column: 'time', unit: 'day_of_week', as: 'weekday' },
    { op: 'aggregate', groupBy: ['hour', 'weekday'], measures: [count] },
    { op: 'sort', by: [{ column: 'hour' }, { column: 'weekday' }] },
    { op: 'limit', n: 9 },
    {
      op: 'sort',
      by: [
        { column: 'count', desc: true },
        { column: 'hour', desc: true },
        { column: 'weekday' },
      ],
    },
    { op: 'limit', n: 4 },
  ],
};

/** Runs chart SQL the way run.ts expands it, over the test rows. */
function expand(sql: string, vars: Record<string, string | undefined>) {
  const values: unknown[] = [];
  const bind = (value: unknown) => `$${values.push(value)}`;
  const text = sql.replace(
    PLACEHOLDER,
    (_, name: string, part: RangePart | undefined) =>
      name === 'result'
        ? '(SELECT * FROM stored)'
        : part
          ? rangePartSql(part, vars[name], bind)
          : `${bind(vars[name] ?? null)}::text`,
  );
  return { text, values };
}

describe(
  'steps written as SQL',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let client: pg.Client;
    before(async () => {
      client = new pg.Client({ connectionString: adminUrl ?? undefined });
      await client.connect();
      await client.query(`CREATE TEMP TABLE stored AS
      SELECT now() - n * interval '17 hours' AS time,
             (now() - n * interval '17 hours')::date AS day,
             (ARRAY['ada', 'bob', 'cyd'])[1 + n % 3] AS client,
             decode(lpad(to_hex(n % 5), 2, '0'), 'hex') AS node,
             (1000 - n)::bigint AS block,
             (n % 7 + 0.5)::numeric AS amount,
             (n % 10 / 10.0)::float8 AS ratio,
             CASE WHEN n % 4 > 0 THEN 'u' || n % 2 END AS "user"
      FROM generate_series(1, 90) AS n`);
    });
    after(() => client.end());

    for (const [name, steps] of Object.entries(PIPELINES)) {
      it(`draws the same rows: ${name}`, async () => {
        const sql = stepsToSql(COLUMNS, steps);
        for (const vars of [
          {},
          { range: '7d', client: 'ada' },
          { range: '3m', client: '' },
          {
            range: `${new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10)}..${new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10)}`,
            client: 'nobody',
          },
        ] as Record<string, string | undefined>[]) {
          const built = buildSql(
            { sql: 'SELECT * FROM stored', columns: COLUMNS },
            steps,
            vars,
          );
          const wanted = await client.query({
            text: built.sql + built.orderBy,
            values: built.values,
            rowMode: 'array',
          });
          const { text, values } = expand(sql, vars);
          const got = await client.query({ text, values, rowMode: 'array' });
          assert.deepEqual(
            got.fields.map((field) => [field.name, field.dataTypeID]),
            wanted.fields.map((field) => [field.name, field.dataTypeID]),
            sql,
          );
          const sorted = (rows: unknown[][]) =>
            steps.some((step) => step.op === 'sort')
              ? rows
              : rows.map((row) => JSON.stringify(row)).toSorted();
          assert.deepEqual(sorted(got.rows), sorted(wanted.rows), sql);
        }
      });
    }

    it('nests under SQL that already read the steps', async () => {
      const inner = stepsToSql(
        COLUMNS,
        PIPELINES['groups over a threshold, ranked'],
      );
      const nested = nestSql(
        'SELECT count(*)::int AS n FROM {{result}}',
        inner,
      );
      assert.deepEqual((await client.query(expand(nested, {}))).rows, [
        { n: 3 },
      ]);
      assert.equal(
        nestSql("SELECT '{{result}}'", inner),
        "SELECT '{{result}}'",
      );
    });
  },
);

describe('what the SQL looks like', () => {
  it('shares one SELECT and keeps plain names', () => {
    assert.equal(
      stepsToSql(COLUMNS, [
        { op: 'bucket', column: 'time', unit: 'day', as: 'period' },
        {
          op: 'aggregate',
          groupBy: ['period'],
          measures: [sum('amount', 'total')],
        },
        { op: 'sort', by: [{ column: 'period' }] },
      ]),
      "SELECT date_trunc('day', time)::date AS period, sum(amount) AS total\nFROM {{result}}\nGROUP BY 1\nORDER BY period",
    );
  });

  it('keeps the hours of a time bucketed by the range', () => {
    const bucket = (column: string, window?: string) =>
      stepsToSql(COLUMNS, [
        {
          op: 'bucket',
          column,
          unit: 'auto',
          as: 'period',
          ...(window ? { window } : {}),
        },
      ]);
    assert.match(bucket('time'), /date_trunc\(\{\{range\.unit\}\}, time\) AS/);
    assert.match(bucket('day'), /day::timestamp\)::date AS/);
    assert.match(bucket('time', '1d'), /date_trunc\('hour', time\) AS/);
    assert.match(bucket('time', '7d'), /date_trunc\('day', time\)::date AS/);
  });

  it('refuses what has no equal rather than change it', () => {
    assert.throws(
      () =>
        stepsToSql(COLUMNS, [
          { op: 'limit', n: 5 },
          { op: 'range', column: 'time', var: 'range' },
        ]),
      Untranslatable,
    );
  });

  it('reads variables and range parts', () => {
    const sql =
      'SELECT {{client}}, {{range.unit}}, {{ range.first_day }} FROM {{result}}';
    assert.deepEqual(sqlVariables(sql), ['client', 'range']);
    assert.deepEqual(sqlRanges(sql), ['range']);
    assert.deepEqual(
      [...variablesOf({ steps: [], encoding: {}, options: {}, sql })],
      ['client', 'range'],
    );
    assert.throws(() => rangePartSql('unit', 'soon', String));
  });
});

describe('the filters and window before the SQL', () => {
  const steps: Step[] = [
    { op: 'range', column: 'time', var: 'range' },
    { op: 'filter', column: 'client', operator: '=', value: { var: 'client' } },
    { op: 'limit', n: 5 },
  ];

  it('come back as they were, order and anchor included', () => {
    const { rows, rest } = splitRows(steps);
    assert.deepEqual(rest, [{ op: 'limit', n: 5 }]);
    assert.deepEqual(rowSteps(fieldsOf(rows), rows), rows);
  });

  it('start a new window from now', () => {
    assert.deepEqual(
      rowSteps({ filters: [], window: { column: 'time', fixed: '7d' } }, []),
      [{ op: 'range', column: 'time', anchor: 'now', window: '7d' }],
    );
  });
});

describe('steps read back as the simple form', () => {
  const FORMS: Array<[VisualizationType, Builder]> = [
    [
      'number',
      {
        filters: [
          { column: 'client', operator: '=', value: { var: 'client' } },
        ],
        window: { column: 'time' },
        measures: [{ ...sum('amount', 'amount'), format: 'compact' }, count],
      },
    ],
    [
      'bar',
      {
        window: { column: 'time', fixed: '30d' },
        groups: [{ column: 'time', unit: 'day' }],
        split: { column: 'client', top: 3 },
        measures: [count],
      },
    ],
    [
      'line',
      {
        window: { column: 'day' },
        groups: [{ column: 'day', unit: 'auto', as: 'day_by' }],
        rolling: 0,
        measures: [count, sum('amount', 'amount')],
      },
    ],
    [
      'share',
      {
        groups: [{ column: 'client' }],
        measures: [count],
        top: { n: 5 },
        share: { of: 'count' },
      },
    ],
    [
      'heatmap',
      {
        groups: [
          { column: 'time', unit: 'hour_of_day' },
          { column: 'time', unit: 'day_of_week' },
        ],
        measures: [count],
      },
    ],
    [
      'table',
      {
        groups: [{ column: 'client' }],
        measures: [count],
        having: [{ column: 'count', operator: '>', value: { literal: 2 } }],
        rank: { by: 'count' },
        limit: 10,
      },
    ],
    ['table', { sort: [{ column: 'time', desc: true }], limit: 100 }],
  ];

  for (const [type, builder] of FORMS) {
    it(`gives a ${type} the steps it had`, () => {
      const { steps, encoding, options } = finalizeConfig(type, {
        steps: [],
        encoding: {},
        options: {},
        builder,
      });
      const back = toBuilder(type, { steps, encoding, options }, COLUMNS);
      assert.ok(back?.builder);
      assert.deepEqual(back.steps, steps);
      assert.deepEqual(back.encoding, encoding);
    });
  }

  const total = (extra: Step[]): VisualizationConfig => ({
    steps: [...extra, { op: 'aggregate', groupBy: [], measures: [count] }],
    encoding: { y: ['count'] },
    options: {},
  });

  it('moves filters ahead of a window only when that keeps the same rows', () => {
    const filter: Step = {
      op: 'filter',
      column: 'client',
      operator: '=',
      value: { literal: 'ada' },
    };
    assert.ok(
      toBuilder(
        'number',
        total([
          { op: 'range', column: 'time', var: 'range', anchor: 'now' },
          filter,
        ]),
        COLUMNS,
      ),
    );
    // The newest block is not the newest block of one client.
    assert.equal(
      toBuilder(
        'number',
        total([
          { op: 'range', column: 'block', var: 'range', anchor: 'now' },
          filter,
        ]),
        COLUMNS,
      ),
      null,
    );
    // Nor does the form count back from the newest row.
    assert.equal(
      toBuilder(
        'number',
        total([{ op: 'range', column: 'time', var: 'range' }]),
        COLUMNS,
      ),
      null,
    );
  });

  it('leaves alone what the form cannot say', () => {
    assert.equal(
      toBuilder(
        'number',
        {
          steps: PIPELINES['newest row'],
          encoding: { y: ['amount'] },
          options: {},
        },
        COLUMNS,
      ),
      null,
    );
    assert.equal(
      toBuilder(
        'number',
        {
          steps: PIPELINES['ratio of totals'],
          encoding: { y: ['share'] },
          options: {},
        },
        COLUMNS,
      ),
      null,
    );
  });
});
