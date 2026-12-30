/**
 * Number tiles compared with their previous period: the window moved back, what
 * it says, and end to end against PostgreSQL (skipped without
 * TEST_ADMIN_DATABASE_URL).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it, mock } from 'node:test';

import { comparisonLine } from '../app/viz/kinds/comparison';
import {
  coversPrevious,
  previousPlan,
  type Comparison,
} from '../lib/viz/comparison';
import { parseConfig, type Options } from '../lib/viz/config';
import { parseSteps, type Step } from '../lib/viz/transform';
import {
  adminUrl,
  context,
  cookieFrom,
  createTestDatabases,
  request,
} from './support';

const PASSWORD = 'correct horse battery staple';
const config = (steps: Step[], sql?: string) => ({
  steps,
  encoding: {},
  options: {},
  ...(sql ? { sql } : {}),
});
const RANGE: Step = { op: 'range', column: 'at', anchor: 'now' };

describe('the previous period of a chart', () => {
  const planned = (range: string, steps: Step[] = [RANGE], sql?: string) =>
    previousPlan(config(steps, sql), { range });

  it('names the window by its length', () => {
    for (const [range, period] of [
      ['7d', 'previous 7 days'],
      ['1m', 'previous month'],
      ['24h', 'previous 24 hours'],
      ['500000', 'previous 500,000'],
      ['2026-01-08..2026-01-14', 'previous 7 days'],
      ['2026-01-08..2026-01-08', 'previous day'],
    ]) {
      const plan = planned(range);
      assert.ok('period' in plan && 'steps' in plan, range);
      assert.equal(plan.period, period);
    }
  });

  it('moves absolute days back by their number', () => {
    const plan = planned('2026-03-01..2026-03-07');
    assert.ok('steps' in plan);
    assert.equal(
      (plan.steps[0] as { window?: string }).window,
      '2026-02-22..2026-02-28',
    );
  });

  it('says why there is none', () => {
    const missing = (plan: ReturnType<typeof previousPlan>) =>
      'missing' in plan ? plan.missing : '';
    assert.match(missing(planned('all')), /^All time/);
    assert.match(missing(planned('7d', [])), /^No range step/);
    assert.match(missing(planned('7d', [RANGE, RANGE])), /^Several/);
    for (const sql of [
      'SELECT 1 FROM {{result}} WHERE at > {{range.start}}',
      'SELECT 1 FROM {{result}} WHERE at > now() - interval \'1 day\'',
      'SELECT 1 FROM {{result}} WHERE at > {{period.start}}',
      "SELECT 1 FROM {{result}} WHERE at > 'today'::timestamptz",
    ])
      assert.match(missing(planned('7d', [RANGE], sql)), /in SQL/);
    assert.ok('steps' in planned('7d', [RANGE], 'SELECT 1 FROM {{result}}'));
  });

  it('only counts as covered when the rows reach back over it', () => {
    const now = '2026-03-31T12:00:00.000Z';
    const covers = (window: string, earliest: unknown, dates = false) =>
      coversPrevious(window, earliest, now, dates);
    assert.equal(covers('7d', '2026-03-17T12:00:00.000Z'), true);
    // A query that keeps exactly two periods starts a little after the edge.
    assert.equal(covers('7d', '2026-03-17T14:00:00.000Z'), true);
    assert.equal(covers('7d', '2026-03-18T12:00:00.000Z'), false);
    assert.equal(covers('7d', null), false);
    assert.equal(covers('7d', '2026-03-18', true), true);
    assert.equal(covers('7d', '2026-03-19', true), false);
    // Two months before 31 March is 31 January; one more would be February's end.
    assert.equal(covers('1m', '2026-01-31T12:00:00.000Z'), true);
    assert.equal(covers('1m', '2026-02-05T12:00:00.000Z'), false);
    assert.equal(
      covers('2026-03-08..2026-03-14', '2026-03-01', true),
      true,
    );
    assert.equal(
      covers('2026-03-08..2026-03-14', '2026-03-02', true),
      false,
    );
    assert.equal(coversPrevious('100', 801, 1000, false), true);
    assert.equal(coversPrevious('100', 810, 1000, false), false);
  });
});

describe('the line under a number tile', () => {
  const line = (
    now: unknown,
    previous: unknown,
    options: Options = { compare: { with: 'previous' } },
    comparison: Comparison | undefined = { period: 'previous 7 days', previous },
  ) =>
    comparisonLine(
      { y: ['n'] },
      options,
      [
        { name: 'n', type: 'bigint' },
        { name: 'before', type: 'bigint' },
      ],
      [[now, previous]],
      comparison,
    );

  it('says how much the figure moved, with its sign', () => {
    assert.equal(line('104', '100')?.text, '+4.0% vs previous 7 days');
    assert.equal(line('96', '100')?.text, '−4.0% vs previous 7 days');
    assert.equal(line('100', '100')?.text, 'No change vs previous 7 days');
    assert.equal(line('100001', '100000')?.text, '+<0.1% vs previous 7 days');
    assert.equal(line('5000', '100')?.text, '+4,900% vs previous 7 days');
    // Less negative is up.
    assert.equal(line('-50', '-100')?.text, '+50.0% vs previous 7 days');
    assert.equal(line('104', '1000')?.title, 'Previous 7 days: 1,000');
  });

  it('moves a share by points', () => {
    const percent: Options = {
      format: 'percent',
      compare: { with: 'previous' },
    };
    assert.equal(line(0.15, 0.1, percent)?.text, '+5.0 pts vs previous 7 days');
    assert.equal(line(0.15, 0, percent)?.text, '+15.0 pts vs previous 7 days');
  });

  it('gives no percentage it cannot give', () => {
    assert.equal(line('5', '0')?.text, 'Previous 7 days: 0');
    assert.match(line('5', '0')?.title ?? '', /no percentage/);
    assert.equal(line('0', '0')?.text, 'No change vs previous 7 days');
    assert.match(line('5', null)?.text ?? '', /^No value/);
    assert.equal(line(null, '5'), null);
    assert.equal(
      line('5', '4', undefined, { missing: 'Because' })?.text,
      'Because',
    );
    assert.equal(
      line('5', '4', undefined, { missing: 'Short', period: 'previous month' })
        ?.title,
      'The stored rows do not cover the whole previous month',
    );
    assert.equal(line('5', '4', {}), null);
  });

  it('colours it only when the chart says which way is good', () => {
    const tone = (now: string, better?: 'up' | 'down') =>
      line(now, '100', { compare: { with: 'previous', better } })?.tone;
    assert.equal(tone('110'), 'neutral');
    assert.equal(tone('110', 'up'), 'good');
    assert.equal(tone('90', 'up'), 'bad');
    assert.equal(tone('110', 'down'), 'bad');
    assert.equal(tone('90', 'down'), 'good');
  });

  it('reads the previous value from a column', () => {
    const compare = { with: 'column', column: 'before' } as const;
    assert.equal(line('110', '100', { compare })?.text, '+10.0% vs previous value');
    assert.equal(
      line('110', '100', { compare: { ...compare, label: 'yesterday' } })?.text,
      '+10.0% vs yesterday',
    );
    assert.match(
      line('1', '1', { compare: { with: 'column', column: 'gone' } })?.text ?? '',
      /No column/,
    );
  });
});

it('never lets a saved step pass the previous window off as the current one', () => {
  assert.deepEqual(parseSteps([{ ...RANGE, previous: true }]), [RANGE]);
});

describe('the compare option', () => {
  const parse = (compare: unknown) =>
    parseConfig({ steps: [], options: { compare } }).options.compare;

  it('keeps what it knows and refuses the rest', () => {
    assert.deepEqual(parse({ with: 'previous', better: 'up', column: 'x' }), {
      with: 'previous',
      better: 'up',
    });
    assert.deepEqual(
      parse({ with: 'column', column: 'before', label: ' yesterday ' }),
      { with: 'column', column: 'before', label: 'yesterday' },
    );
    assert.equal(parse(null), undefined);
    assert.throws(() => parse({ with: 'column' }), /column is required/);
    assert.throws(() => parse({ with: 'last year' }), /previous or column/);
    assert.throws(() => parse({ with: 'previous', better: 'sideways' }), /up or down/);
  });
});

describe(
  'a number tile compared, end to end',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    type Data = { rows: unknown[][]; comparison?: Record<string, unknown> };
    let cookie = '';
    let close: () => Promise<void>;
    let preview: (
      steps: unknown[],
      range: string,
      more?: {
        type?: string;
        sql?: string;
        options?: unknown;
        y?: string;
        network?: string;
      },
    ) => Promise<Data>;

    before(async () => {
      mock.module('server-only', { exports: {} });
      const databases = await createTestDatabases();
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
        { id: 'dev', label: 'Dev', databaseUrl: databases.readOnly.dev },
      ]);
      const { hashPassword } = await import('../lib/auth/password');
      process.env.CAIRN_EDITOR_PASSWORD_HASH = await hashPassword(PASSWORD);
      const login = await import('../app/api/v1/auth/login/route');
      const queries = await import('../app/api/v1/queries/route');
      const runs = await import('../app/api/v1/queries/[slug]/run/route');
      const previews = await import('../app/api/v1/visualizations/preview/route');
      const runner = await import('../lib/query/runner');
      const app = await import('../lib/db/app');
      close = async () => {
        await runner.closeQueryPools();
        await app.closeAppDb();
      };
      cookie = cookieFrom(
        await login.POST(
          request('POST', '/api/v1/auth/login', { body: { password: PASSWORD } }),
          undefined,
        ),
      );
      // One row a day for 21 days, the newest an hour old: amounts 1, 2, 3…
      // going back, and a balance of 100, 99, 98… Only 9 days on dev.
      const created = await queries.POST(
        request('POST', '/api/v1/queries', {
          cookie,
          body: {
            slug: 'daily',
            title: 'Daily',
            sql: `SELECT now() - make_interval(days => d, hours => 1) AS at, current_date - d AS day, 1000 - d AS block, d + 1 AS amount, 100 - d AS balance FROM generate_series(0, CASE WHEN current_database() LIKE '%dev%' THEN 8 ELSE 20 END) AS d`,
          },
        }),
        undefined,
      );
      assert.equal(created.status, 201, await created.clone().text());
      const run = await runs.POST(
        request('POST', '/api/v1/queries/daily/run', {
          cookie,
          body: { network: 'all' },
        }),
        context({ slug: 'daily' }),
      );
      assert.equal(run.status, 200);
      preview = async (steps, range, more = {}) => {
        const response = await previews.POST(
          request('POST', '/api/v1/visualizations/preview', {
            cookie,
            body: {
              query: 'daily',
              type: more.type ?? 'number',
              network: more.network ?? 'jura',
              vars: { range },
              config: {
                steps,
                sql: more.sql,
                encoding: { y: [more.y ?? 'n'] },
                options: more.options ?? { compare: { with: 'previous' } },
              },
            },
          }),
          undefined,
        );
        assert.equal(response.status, 200, await response.clone().text());
        return (await response.json()) as Data;
      };
    });

    after(() => close?.());

    const sum = {
      op: 'aggregate',
      groupBy: [],
      measures: [{ fn: 'sum', columns: ['amount'], as: 'n' }],
    };
    const latest = [
      { op: 'sort', by: [{ column: 'at', desc: true }] },
      { op: 'limit', n: 1 },
    ];

    it('compares a total with the total before', async () => {
      for (const range of [
        { op: 'range', column: 'at', anchor: 'now' },
        { op: 'range', column: 'at' },
        { op: 'range', column: 'day', anchor: 'now' },
      ]) {
        const data = await preview([range, sum], '7d');
        assert.equal(Number(data.rows[0][0]), 28);
        assert.equal(Number(data.comparison?.previous), 77);
        assert.equal(data.comparison?.period, 'previous 7 days');
      }
    });

    it('compares a balance with the balance at the end of the period before', async () => {
      const data = await preview(
        [{ op: 'range', column: 'at', anchor: 'now' }, ...latest],
        '7d',
        { y: 'balance' },
      );
      assert.equal(Number(data.comparison?.previous), 93);
    });

    it('compares absolute days and block windows', async () => {
      const day = (back: number) =>
        new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
      const days = await preview(
        [{ op: 'range', column: 'day' }, sum],
        `${day(6)}..${day(3)}`,
      );
      assert.equal(Number(days.rows[0][0]), 4 + 5 + 6 + 7);
      assert.equal(Number(days.comparison?.previous), 8 + 9 + 10 + 11);
      const blocks = await preview([{ op: 'range', column: 'block' }, sum], '5');
      assert.equal(Number(blocks.rows[0][0]), 15);
      assert.equal(Number(blocks.comparison?.previous), 40);
      // The simple form's range counts back from now, which blocks do not have.
      const fromNow = await preview(
        [{ op: 'range', column: 'block', anchor: 'now' }, sum],
        '5',
      );
      assert.equal(Number(fromNow.comparison?.previous), 40);
    });

    it('compares several data sources only when each goes back far enough', async () => {
      const steps = [{ op: 'range', column: 'at', anchor: 'now' }, sum];
      const week = await preview(steps, '7d', { network: 'all' });
      assert.equal(Number(week.rows[0][0]), 56);
      assert.match(String(week.comparison?.missing), /Not enough history/);
      const days = await preview(steps, '3d', { network: 'all' });
      assert.equal(Number(days.comparison?.previous), 2 * (4 + 5 + 6));
    });

    it('does not compare whole days by the hour', async () => {
      const data = await preview(
        [{ op: 'range', column: 'day', anchor: 'now' }, sum],
        '12h',
      );
      assert.match(String(data.comparison?.missing), /by the hour/);
    });

    it('follows a filter without taking it for missing data', async () => {
      const data = await preview(
        [
          {
            op: 'filter',
            column: 'amount',
            operator: '<=',
            value: { literal: 9 },
          },
          { op: 'range', column: 'at', anchor: 'now' },
          sum,
        ],
        '7d',
      );
      assert.equal(Number(data.comparison?.previous), 8 + 9);
    });

    it('moves the rows SQL reads through its range step', async () => {
      const data = await preview([{ op: 'range', column: 'at' }], '7d', {
        sql: 'SELECT sum(amount) AS n FROM {{result}}',
      });
      assert.equal(Number(data.comparison?.previous), 77);
    });

    it('says why there is none, and keeps the figure', async () => {
      const range = { op: 'range', column: 'at', anchor: 'now' };
      const far = await preview([range, sum], '15d');
      assert.match(String(far.comparison?.missing), /Not enough history/);
      const all = await preview([range, sum], 'all');
      assert.match(String(all.comparison?.missing), /^All time/);
      assert.equal(Number(all.rows[0][0]), 231);
    });

    it('adds nothing to a chart that does not ask', async () => {
      const steps = [{ op: 'range', column: 'at' }, sum];
      const plain = await preview(steps, '7d', { options: {} });
      assert.equal('comparison' in plain, false);
      const bar = await preview(steps, '7d', { type: 'bar' });
      assert.equal('comparison' in bar, false);
    });
  },
);
