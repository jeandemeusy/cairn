/**
 * Absolute date ranges: parsing, and, against real PostgreSQL, the rows a
 * range step keeps. The database part is skipped without
 * TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { Client } from 'pg';

import { parseDateRange, utcDay } from '@/lib/viz/date-range';
import { buildSql } from '@/lib/viz/transform';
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
