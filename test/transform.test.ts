/**
 * Step compilation details that need no database: which window a range step
 * reads and which unit an `auto` bucket picks.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseDateRange } from '@/lib/viz/range';
import {
  buildSql,
  niceSize,
  parseSteps,
  rangeCount,
  rangeDays,
} from '../lib/viz/transform';
import { parseVariables } from '../lib/viz/store';

const base = {
  sql: 'SELECT * FROM t',
  columns: [
    { name: 'day', type: 'date' as const },
    { name: 'at', type: 'timestamptz' as const },
    { name: 'gigabytes', type: 'float' as const },
  ],
};

describe('buildSql ordering', () => {
  const sorted = [
    { op: 'sort' as const, by: [{ column: 'day', desc: true }] },
    { op: 'limit' as const, n: 3 },
  ];

  it('leaves the final sort and the cap to the caller', () => {
    const built = buildSql(base, sorted, {});
    assert.match(built.sql, /ORDER BY "day" DESC NULLS LAST LIMIT 3/);
    assert.doesNotMatch(built.sql, /FROM s\d+ ORDER BY "day" DESC NULLS LAST$/);
    assert.doesNotMatch(built.sql, /LIMIT 50001/);
    assert.equal(built.orderBy, ' ORDER BY "day" DESC NULLS LAST');
  });

  it('has no final sort without a sort step', () => {
    assert.equal(buildSql(base, [], {}).orderBy, '');
  });
});

describe('range and bucket steps', () => {
  it('reads a fixed window over the range variable', () => {
    const built = buildSql(
      base,
      [{ op: 'range', column: 'day', window: '31d', anchor: 'now' }],
      { range: '7d' },
    );
    assert.deepEqual(built.values, ['31 days']);
  });

  it('skips a range step on "all"', () => {
    const built = buildSql(base, [{ op: 'range', column: 'day' }], {
      range: 'all',
    });
    assert.deepEqual(built.values, []);
  });

  it('buckets by hour up to 2 days, by day up to two months, by week beyond', () => {
    const unit = (range: string, column = 'day') =>
      /date_trunc\('(\w+)'/.exec(
        buildSql(base, [{ op: 'bucket', column, unit: 'auto', as: 'period' }], {
          range,
        }).sql,
      )?.[1];
    assert.equal(unit('7d'), 'day');
    assert.equal(unit('31d'), 'day');
    assert.equal(unit('60d'), 'day');
    assert.equal(unit('2m'), 'day');
    assert.equal(unit('63d'), 'week');
    assert.equal(unit('90d'), 'week');
    for (const range of ['12h', '48h', '2d', '2020-01-01..2020-01-02']) {
      assert.equal(unit(range, 'at'), 'hour');
      // A date has no hours.
      assert.equal(unit(range), 'day');
    }
    assert.equal(unit('2020-01-01..2020-01-03', 'at'), 'day');
    assert.equal(unit('all'), 'week');
  });

  it('measures ranges in days', () => {
    assert.equal(rangeDays('31d'), 31);
    assert.equal(rangeDays('2w'), 14);
    assert.equal(rangeDays('12h'), 0.5);
    assert.equal(rangeDays('all'), null);
  });
});

describe('windows and bins over a number column', () => {
  const blocks = {
    sql: 'SELECT * FROM t',
    columns: [
      { name: 'block', type: 'bigint' as const },
      { name: 'head', type: 'bigint' as const },
      { name: 'gigabytes', type: 'float' as const },
    ],
  };

  it('counts a window back from the newest value, or from an anchor column', () => {
    const latest = buildSql(blocks, [{ op: 'range', column: 'block' }], {
      range: '500000',
    });
    assert.match(latest.sql, /"block" > \(SELECT max\("block"\)/);
    assert.deepEqual(latest.values, [500000]);
    const anchored = buildSql(
      blocks,
      [{ op: 'range', column: 'block', window: '1000', anchorColumn: 'head' }],
      {},
    );
    assert.match(anchored.sql, /"block" > "head" - \$1::numeric/);
    assert.deepEqual(anchored.values, [1000]);
  });

  it('refuses a date window over a number column', () => {
    assert.throws(
      () =>
        buildSql(blocks, [{ op: 'range', column: 'block' }], { range: '7d' }),
      /whole count/,
    );
  });

  it('bins to about forty round widths over the window, or a fixed size', () => {
    const width = (range: string) =>
      buildSql(
        blocks,
        [{ op: 'bucket', column: 'block', unit: 'auto', as: 'period' }],
        { range },
      ).values[0];
    assert.equal(width('100000'), 5000);
    assert.equal(width('500000'), 20000);
    assert.equal(width('2000000'), 50000);
    const fixed = buildSql(
      blocks,
      [{ op: 'bucket', column: 'block', unit: 'auto', size: 100, as: 'bin' }],
      {},
    );
    assert.deepEqual(fixed.values, [100]);
    assert.match(fixed.sql, /::bigint AS "bin"/);
  });

  it('reads counts and rounds widths', () => {
    assert.equal(rangeCount('all'), null);
    assert.equal(rangeCount('500000'), 500000);
    assert.throws(() => rangeCount('31d'));
    assert.equal(niceSize(12_500), 20_000);
    assert.equal(niceSize(2_500), 5_000);
    assert.equal(niceSize(2_000), 2_000);
    assert.equal(niceSize(0.3), 1);
  });
});

describe('dashboard variables', () => {
  it('keeps the visibility choice and defaults to showing the label', () => {
    const [hidden, shown, defaulted] = parseVariables([
      { name: 'hidden', type: 'text', showLabel: false },
      { name: 'shown', type: 'text', showLabel: true },
      { name: 'defaulted', type: 'text' },
    ]);
    assert.equal(hidden.showLabel, false);
    assert.equal(shown.showLabel, undefined);
    assert.equal(defaulted.showLabel, undefined);
    assert.throws(
      () => parseVariables([{ name: 'bad', type: 'text', showLabel: 'false' }]),
      /showLabel/,
    );
  });

  it('keeps a hidden variable and rejects a non-boolean flag', () => {
    const [hidden, shown] = parseVariables([
      { name: 'secret', type: 'text', hidden: true, default: 'abc' },
      { name: 'plain', type: 'text', hidden: false },
    ]);
    assert.equal(hidden.hidden, true);
    assert.equal(hidden.default, 'abc');
    assert.equal(shown.hidden, undefined);
    assert.throws(
      () => parseVariables([{ name: 'bad', type: 'text', hidden: 'yes' }]),
      /hidden/,
    );
  });
  it('keeps labels only for options that exist', () => {
    const [range] = parseVariables([
      {
        name: 'range',
        type: 'range',
        options: ['7d', '31d', 'all'],
        labels: { '31d': 'Last 30 days', '90d': 'Last 90 days', all: '' },
      },
    ]);
    assert.deepEqual(range.labels, { '31d': 'Last 30 days' });
  });
});

describe('window steps', () => {
  const window = (fn: unknown) => ({
    op: 'window',
    fn,
    column: 'gigabytes',
    as: 'running',
  });

  it('writes only a known window function into the SQL', () => {
    for (const fn of [
      'min',
      'max',
      'sum',
      'count',
      'first_value',
      'row_number',
      'rank',
    ]) {
      const built = buildSql(base, [window(fn) as never], {});
      assert.match(built.sql, new RegExp(`${fn}\\(`));
    }
  });

  it('refuses a function name that is more than a name', () => {
    const attack =
      'max(1) OVER () FROM s0) SELECT 1; UPDATE users SET role = $$admin$$; WITH s1 AS (SELECT 1';
    for (const fn of [attack, 'MAX', 'max ', 'avg', '', 7, null, undefined]) {
      assert.throws(
        () => buildSql(base, [window(fn) as never], {}),
        /unknown window function/,
        String(fn),
      );
      assert.throws(
        () => parseSteps([window(fn)]),
        /unknown window function/,
        String(fn),
      );
    }
  });
});

describe('absolute date ranges', () => {
  const now = new Date('2026-06-15T10:00:00Z');
  const base = {
    sql: 'SELECT * FROM t',
    columns: [
      { name: 'day', type: 'date' as const },
      { name: 'at', type: 'timestamptz' as const },
      { name: 'local', type: 'timestamp' as const },
    ],
  };
  const range = (column: string, value: string) =>
    buildSql(base, [{ op: 'range', column, anchor: 'now' }], { range: value });

  it('parses a range and a since date, ends inclusive', () => {
    assert.deepEqual(parseDateRange('2026-06-01..2026-06-07', now), {
      from: '2026-06-01',
      to: '2026-06-07',
      days: 7,
    });
    assert.deepEqual(parseDateRange('2026-06-10..', now), {
      from: '2026-06-10',
      to: '2026-06-15',
      days: 6,
    });
    assert.equal(parseDateRange('7d', now), null);
    assert.equal(parseDateRange('all', now), null);
  });

  it('rejects bad dates, reversed ranges and the future', () => {
    for (const value of [
      '2026-02-31..2026-03-01',
      '2026-13-01..',
      '2026-06-10..2026-06-01',
      '2026-06-16..',
      '0000-01-01..2026-06-01',
      '2026-06-01..2026-06-16',
    ])
      assert.throws(() => parseDateRange(value, now), { status: 400 });
  });

  it('binds the dates and never writes them into the SQL', () => {
    for (const column of ['day', 'at', 'local']) {
      const built = range(column, '2020-01-01..2020-01-31');
      assert.ok(!built.sql.includes('2020'));
      assert.deepEqual(built.values, ['2020-01-01', '2020-01-31']);
    }
    assert.match(
      range('at', '2020-01-01..2020-01-31').sql,
      /AT TIME ZONE 'UTC'/,
    );
  });

  it('counts the days for an auto bucket', () => {
    assert.equal(rangeDays('2020-01-01..2020-01-31'), 31);
    assert.equal(rangeDays('2020-01-01..2020-03-01'), 61);
  });

  it('keeps presets as they were', () => {
    assert.deepEqual(range('day', '7d').values, ['7 days']);
  });
});
