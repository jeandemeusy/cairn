/**
 * Absolute date ranges: parsing, and, against real PostgreSQL, the rows a
 * range step keeps. The database part is skipped without
 * TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { Client } from 'pg';

import { resolveVariables } from '@/lib/viz/dashboard-data';
import {
  hourWindow,
  isAcceptedRangeValue,
  isTimeRangeOptions,
  unlistedWindow,
  parseDateRange,
  DAY,
  RELATIVE_UNITS,
  parseRange,
  utcDay,
} from '@/lib/viz/range';
import { buildSql, rangeDays, rangeInterval } from '@/lib/viz/transform';
import { adminUrl, createTestDatabases } from './support';

const now = new Date('2026-06-15T23:30:00Z');

describe('parseDateRange', () => {
  it('reads a closed range with both days inclusive', () => {
    assert.deepEqual(parseDateRange('2026-06-01..2026-06-01', now), {
      from: '2026-06-01',
      to: '2026-06-01',
      days: 1,
    });
    assert.equal(parseDateRange(' 2026-05-01..2026-05-31 ', now)?.days, 31);
  });

  it('ends a since range on the UTC day of now', () => {
    const late = new Date('2026-06-15T23:59:59Z');
    assert.equal(parseDateRange('2026-06-14..', late)?.to, '2026-06-15');
    assert.equal(utcDay(new Date('2026-06-16T00:00:00Z')), '2026-06-16');
    assert.equal(
      parseDateRange('2026-06-15..', new Date('2026-06-16T00:00:00Z'))?.to,
      '2026-06-16',
    );
  });

  it('accepts today as start and end', () => {
    assert.equal(parseDateRange('2026-06-15..2026-06-15', now)?.days, 1);
  });

  it('leaves presets and non-strings alone', () => {
    for (const value of ['7d', '12h', 'all', '', '2026-06-01', 5, null])
      assert.equal(parseDateRange(value, now), null);
  });

  it('rejects impossible dates, a start after the end and the future', () => {
    for (const value of [
      '2026-02-30..',
      '2026-00-10..2026-06-01',
      '2026-06-01..2026-06-31',
      '2026-06-10..2026-06-09',
      '2026-06-16..',
      '2026-06-01..2026-06-16',
    ])
      assert.throws(() => parseDateRange(value, now), { status: 400 });
  });

  it('accepts a leap day only in a leap year', () => {
    assert.ok(parseDateRange('2024-02-29..2024-03-01', now));
    assert.throws(() => parseDateRange('2025-02-29..', now), { status: 400 });
  });
});

describe('absolute range against PostgreSQL', { skip: !adminUrl }, () => {
  let client: Client;
  const base = {
    sql: 'SELECT * FROM events',
    columns: [
      { name: 'id', type: 'integer' as const },
      { name: 'day', type: 'date' as const },
      { name: 'at', type: 'timestamptz' as const },
      { name: 'local', type: 'timestamp' as const },
    ],
  };

  before(async () => {
    const databases = await createTestDatabases('cairn_dr');
    client = new Client({ connectionString: databases.appUrl });
    await client.connect();
    await client.query("SET TIME ZONE 'Europe/Paris'");
    await client.query(
      'CREATE TEMP TABLE events (id int, day date, at timestamptz, local timestamp)',
    );
    const rows: Array<[number, string, string, string]> = [
      [1, '2026-01-30', '2026-01-30T23:59:59Z', '2026-01-30 23:59:59'],
      [2, '2026-01-31', '2026-01-31T00:00:00Z', '2026-01-31 00:00:00'],
      [3, '2026-02-15', '2026-02-15T23:59:59Z', '2026-02-15 23:59:59'],
      [4, '2026-02-16', '2026-02-16T00:00:00Z', '2026-02-16 00:00:00'],
    ];
    for (const row of rows)
      await client.query('INSERT INTO events VALUES ($1, $2, $3, $4)', row);
  });

  after(async () => {
    await client?.end();
  });

  async function ids(column: string, range: string): Promise<number[]> {
    const built = buildSql(base, [{ op: 'range', column, anchor: 'now' }], {
      range,
    });
    const result = await client.query(
      `SELECT id FROM (${built.sql}) r ORDER BY id`,
      built.values,
    );
    return result.rows.map((row) => row.id);
  }

  for (const column of ['day', 'at', 'local']) {
    it(`keeps both UTC days whole on a ${column} column`, async () => {
      assert.deepEqual(await ids(column, '2026-01-31..2026-02-15'), [2, 3]);
    });

    it(`keeps a single day on a ${column} column`, async () => {
      assert.deepEqual(await ids(column, '2026-02-16..2026-02-16'), [4]);
    });
  }
});

describe('parseRange', () => {
  it('reads every form of a range', () => {
    assert.deepEqual(parseRange('all'), { kind: 'all' });
    assert.deepEqual(parseRange(undefined), { kind: 'all' });
    assert.deepEqual(parseRange('12h'), {
      kind: 'relative',
      count: 12,
      unit: 'h',
    });
    assert.deepEqual(parseRange('6m'), {
      kind: 'relative',
      count: 6,
      unit: 'm',
    });
    assert.deepEqual(parseRange('2026-06-01..2026-06-03', now), {
      kind: 'absolute',
      from: '2026-06-01',
      to: '2026-06-03',
      days: 3,
    });
    assert.equal(parseRange('2026-06-10..', now)?.kind, 'absolute');
  });

  it('returns null for junk', () => {
    for (const value of ['x', '7', '7y', '2026-06-01', '..2026-06-01'])
      assert.equal(parseRange(value), null);
    assert.throws(() => parseRange('2999-01-01..'), { status: 400 });
  });
});

describe('range options', () => {
  it('tells time ranges from other variables', () => {
    assert.equal(isTimeRangeOptions(['7d', '30d', 'all']), true);
    assert.equal(isTimeRangeOptions(['all']), false);
    assert.equal(isTimeRangeOptions(['100000', '500000']), false);
    assert.equal(isTimeRangeOptions(['7d', 'x']), false);
    assert.equal(isTimeRangeOptions(undefined), false);
  });

  it('accepts a custom range only on a time range variable', () => {
    const time = { type: 'range', options: ['7d', 'all'] };
    const blocks = { type: 'range', options: ['100000', 'all'] };
    const select = { type: 'select', options: ['7d', 'all'] };
    const value = '2026-01-01..2026-01-31';
    assert.equal(isAcceptedRangeValue(time, '7d'), true);
    assert.equal(isAcceptedRangeValue(time, value), true);
    assert.equal(isAcceptedRangeValue(select, '30d'), false);
    assert.equal(isAcceptedRangeValue(blocks, value), false);
    assert.equal(isAcceptedRangeValue(select, value), false);
  });

  it('accepts a trailing window no option lists, and names it', () => {
    const time = { type: 'range', options: ['7d', 'all'] };
    for (const [value, name] of [
      ['2d', '2 days'],
      ['1w', '1 week'],
      ['12h', '12 hours'],
    ]) {
      assert.equal(isAcceptedRangeValue(time, value), true, value);
      assert.equal(unlistedWindow(time, value), name);
    }
    for (const value of ['7d', 'all', '0d', 'soon', '2026-01-01..', undefined])
      assert.equal(unlistedWindow(time, value), null, value);
    assert.equal(isAcceptedRangeValue(time, '0d'), false);
    const blocks = { type: 'range', options: ['100000', 'all'] };
    assert.equal(isAcceptedRangeValue(blocks, '2d'), false);
  });

  it('does not accept, or throw on, a range that is written wrong', () => {
    const time = { type: 'range', options: ['7d', 'all'] };
    for (const value of [
      '2026-02-30..2026-03-01',
      '2026-03-05..2026-03-01',
      '2026-01-01..2999-01-01',
      '2999-01-01..',
    ]) {
      assert.equal(isAcceptedRangeValue(time, value), false, value);
    }
  });

  describe('when dashboards resolve their variables', () => {
    const saved = {
      DATA_SOURCES: process.env.DATA_SOURCES,
      DATABASE_URL: process.env.DATABASE_URL,
    };
    before(() => {
      delete process.env.DATABASE_URL;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: 'postgres://unused/jura' },
      ]);
    });
    after(() => {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });

    it('keeps a custom range', () => {
      const value = '2026-01-01..2026-01-31';
      const variable = (
        name: string,
        type: 'range' | 'select',
        options: string[],
      ) => ({ name, label: name, type, options, default: options[0] }) as never;
      const resolved = resolveVariables(
        [
          variable('range', 'range', ['7d', '30d', 'all']),
          variable('blocks', 'range', ['100000', 'all']),
          variable('pick', 'select', ['7d', 'all']),
        ],
        { range: value, blocks: value, pick: value },
      );
      assert.equal(resolved.range, value);
      const range = [variable('range', 'range', ['7d', '30d'])];
      assert.equal(resolveVariables(range, { range: '2d' }).range, '2d');
      assert.equal(resolved.blocks, '100000');
      assert.equal(resolved.pick, '7d');
    });

    it('falls back to the default on a range that is written wrong', () => {
      const range = {
        name: 'range',
        label: 'range',
        type: 'range',
        options: ['7d', '30d', 'all'],
        default: '30d',
      } as never;
      for (const value of [
        '2026-02-30..2026-03-01',
        '2026-03-05..2026-03-01',
        '2999-01-01..',
      ]) {
        assert.equal(resolveVariables([range], { range: value }).range, '30d');
      }
    });
  });
});

describe('relative units', () => {
  it('shares one table between the day count and the interval', () => {
    assert.equal(DAY, 86_400_000);
    assert.equal(rangeDays('12h'), 0.5);
    assert.equal(rangeDays('2w'), 14);
    assert.equal(rangeDays('6m'), (6 * RELATIVE_UNITS.m.hours) / 24);
    assert.equal(rangeDays('7h'), 7 / 24);
    assert.equal(rangeInterval('7d'), '7 days');
    assert.equal(rangeInterval('6m'), '6 months');
    assert.equal(rangeInterval('all'), null);
    assert.throws(() => rangeInterval('soon'));
  });
});

describe('hourWindow', () => {
  const now = new Date('2026-12-28T13:21:00Z');
  const range = { op: 'range', var: 'range', anchor: 'now' };
  const auto = { op: 'bucket', unit: 'auto' };
  const read = (value: string, config: object = { steps: [range, auto] }) => {
    const found = hourWindow(config as never, { range: value }, now);
    return (
      found &&
      [found.from, found.to].map((at) => new Date(at).toISOString().slice(0, 13))
    );
  };

  it('spans a trailing window and whole days, up to now', () => {
    assert.deepEqual(read('1d'), ['2026-12-27T13', '2026-12-28T13']);
    assert.deepEqual(read('2d'), ['2026-12-26T13', '2026-12-28T13']);
    assert.deepEqual(read('2026-12-24..2026-12-25'), [
      '2026-12-24T00',
      '2026-12-25T23',
    ]);
    assert.deepEqual(read('2026-12-28..'), ['2026-12-28T00', '2026-12-28T13']);
  });

  it('reads a chart grouped in SQL', () => {
    const sql = 'SELECT date_trunc({{range.unit}}, time) FROM {{result}}';
    assert.ok(read('1d', { steps: [range], sql }));
    assert.equal(read('1d', { steps: [range], sql: 'SELECT 1' }), undefined);
  });

  it('leaves longer windows, open ones and other groupings alone', () => {
    for (const value of ['7d', 'all', '2026-12-01..2026-12-28', '2026-02-30..'])
      assert.equal(read(value), undefined, value);
    assert.equal(
      read('1d', { steps: [range, { op: 'bucket', unit: 'day' }] }),
      undefined,
    );
    const latest = { op: 'range', var: 'range' };
    assert.equal(read('1d', { steps: [latest, auto] }), undefined);
    assert.equal(hourWindow(undefined, {}, now), undefined);
  });
});
