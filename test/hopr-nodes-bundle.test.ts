/**
 * The hopr-nodes bundle on logs written the way the Channels contract emits
 * them: an opening and a redemption are two events each, and a redemption pays
 * into the redeemer's own channel back when there is one. Every query runs on
 * them, then every chart on its query's result.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';

import pg from 'pg';

import { parseBundle } from '../lib/bundles/format';
import { columnType, type ColumnType } from '../lib/query/columns';
import { compile } from '../lib/query/compile';
import { expandEventTopics } from '../lib/query/event-topic';
import { parseConfig, parseType } from '../lib/viz/config';
import { buildSql, parseSteps } from '../lib/viz/transform';
import { parseVariables } from '../lib/viz/variables';
import { parseWidgetOptions } from '../lib/viz/widgets';
import { builtinSource } from './builtin-source';
import { expandChartSql } from './chart-sql';
import { adminUrl } from './support';

type Row = Record<string, unknown>;
type Chart = {
  key: string;
  query: string;
  type: string;
  config: { sql: string; steps: unknown[]; encoding: Row; options: Row };
};

const load = async () =>
  JSON.parse(await readFile('examples/bundles/hopr-nodes.json', 'utf8'));

const A = 'a1'.repeat(20);
const B = 'b2'.repeat(20);
const C = 'c3'.repeat(20);
const D = 'd4'.repeat(20);
const E = 'e5'.repeat(20);
const SAFE = '5a'.repeat(20);
const X = '01'.repeat(32); // A to B
const Y = '02'.repeat(32); // B to A
const Z = '03'.repeat(32); // C to B
const W = '05'.repeat(32); // A to C
const BUSY = '06'.repeat(32); // D to E
const STUCK = '07'.repeat(32); // D to E, closing
const LEFT = '08'.repeat(32); // E to D, closing for days
const ORPHAN = '04'.repeat(32);

const word = (hex: string) => hex.padStart(64, '0');
const state = (status: number, epoch: number, tokens: number) =>
  '00'.repeat(6) +
  status.toString(16).padStart(2, '0') +
  epoch.toString(16).padStart(6, '0') +
  '00'.repeat(10) +
  (BigInt(Math.round(tokens * 1000)) * 10n ** 15n)
    .toString(16)
    .padStart(24, '0');

const opened = 'ChannelOpened(bytes32,address,address,bytes32)';
const increased = 'ChannelBalanceIncreased(bytes32,bytes32)';
const decreased = 'ChannelBalanceDecreased(bytes32,bytes32)';
const redeemed = 'TicketRedeemed(bytes32,bytes32)';
const closing = 'OutgoingChannelClosureInitiated(bytes32,bytes32)';
const closed = 'ChannelClosed(bytes32,bytes32)';
const transfer = 'Transfer(address,address,uint256)';
const WXHOPR = 'd4fdec44db9d44b8f2b6d529620f9c0c7066a2c1';
const tokens = (amount: number) =>
  word((BigInt(amount) * 10n ** 18n).toString(16));

/** One transaction: how many days ago, and its logs as [event, topics, data]. */
type Transaction = [days: number, logs: [string, string, string][]];

const open = (
  id: string,
  from: string,
  to: string,
  epoch: number,
  tokens: number,
) =>
  [
    [opened, id + word(from) + word(to), state(1, epoch, tokens)],
    [increased, id, state(1, epoch, tokens)],
  ] as [string, string, string][];

const TRANSACTIONS: Transaction[] = [
  [
    101,
    [
      [
        'KeyBinding(bytes32,bytes32,bytes32,address,uint256)',
        '',
        '00'.repeat(96) + word(B) + word('2a'),
      ],
    ],
  ],
  [
    101,
    [
      [
        'AddressAnnouncement(address,string)',
        '',
        word(B) +
          word('40') +
          word('16') +
          Buffer.from('/ip4/192.0.2.1/tcp/909').toString('hex').padEnd(64, '0'),
      ],
    ],
  ],
  [101, [['RegisteredNodeSafe(address,address)', word(SAFE) + word(B), '']]],
  [100, open(X, A, B, 1, 10)],
  [90, open(Y, B, A, 1, 5)],
  [80, [[increased, X, state(1, 1, 15)]]],
  // B redeems 2 from X, which the contract pays into Y.
  [
    50,
    [
      [decreased, X, state(1, 1, 13)],
      [redeemed, X, state(1, 1, 13)],
      [increased, Y, state(1, 1, 7)],
    ],
  ],
  [40, [[closing, X, state(2, 1, 13)]]],
  [39.8, [[closing, X, state(2, 1, 13)]]],
  [39.5, [[closing, X, state(2, 1, 13)]]],
  [39, [[closed, X, state(0, 1, 0)]]],
  [20, open(X, A, B, 2, 4)],
  [10, open(Z, C, B, 1, 1)],
  [5, [[closed, Z, state(0, 1, 0)]]],
  // Two tickets redeemed in one transaction.
  [
    3,
    [
      [decreased, X, state(1, 2, 3)],
      [redeemed, X, state(1, 2, 3)],
      [increased, Y, state(1, 1, 8)],
      [decreased, X, state(1, 2, 2.5)],
      [redeemed, X, state(1, 2, 2.5)],
      [increased, Y, state(1, 1, 8.5)],
    ],
  ],
  // Opened again although the log lacks the closing in between.
  [60, open(W, A, C, 1, 1)],
  [30, open(W, A, C, 2, 1)],
  // The Safe receives 100 and pays 40 out; another holder's transfer is not its.
  [70, [[transfer, word(C) + word(SAFE), tokens(100)]]],
  [15, [[transfer, word(SAFE) + word(A), tokens(40)]]],
  [14, [[transfer, word(A) + word(C), tokens(7)]]],
  // C shares the Safe; A joined it and left.
  [13, [['RegisteredNodeSafe(address,address)', word(SAFE) + word(C), '']]],
  [12, [['RegisteredNodeSafe(address,address)', word(SAFE) + word(A), '']]],
  [11, [['DergisteredNodeSafe(address,address)', word(SAFE) + word(A), '']]],
  // More operations than are kept one by one: D pays E 1,200 times, one wxHOPR
  // each, over 24 days.
  [30, open(BUSY, D, E, 1, 2000)],
  ...Array.from(
    { length: 1200 },
    (_, index): Transaction => [
      29 - index * 0.02,
      [
        [decreased, BUSY, state(1, 1, 1999 - index)],
        [redeemed, BUSY, state(1, 1, 1999 - index)],
      ],
    ],
  ),
  // D starts closing another channel to E, twice too often.
  [6, open(STUCK, D, E, 1, 1)],
  [0.3, [[closing, STUCK, state(2, 1, 1)]]],
  [0.2, [[closing, STUCK, state(2, 1, 1)]]],
  [0.1, [[closing, STUCK, state(2, 1, 1)]]],
  // So does E, on a channel it opened 9 days ago; it redeemed since.
  [9, open(LEFT, E, D, 1, 1)],
  [8.5, [[closing, LEFT, state(2, 1, 1)]]],
  [8, [[closing, LEFT, state(2, 1, 1)]]],
  // A channel whose opening is not in the log.
  [2, [[increased, ORPHAN, state(1, 1, 99)]]],
];

describe('hopr nodes bundle', () => {
  it('passes the checks an import makes', async () => {
    const raw = await load();
    assert.equal(parseBundle(raw).name, 'hopr-nodes');
    for (const chart of raw.charts as Chart[]) {
      parseType(chart.type);
      parseConfig(chart.config);
    }
    for (const dashboard of raw.dashboards) {
      parseVariables(dashboard.variables);
      for (const [index, widget] of dashboard.widgets.entries())
        parseWidgetOptions(widget.options, `widgets[${index}]`);
    }
  });

  it('shares no item with the other example bundles', async () => {
    const names = (bundle: Row) => [
      ...(bundle.queries as { slug: string }[]).map((query) => query.slug),
      ...(bundle.dashboards as { slug: string }[]).map((entry) => entry.slug),
    ];
    const own = new Set(names(await load()));
    for (const other of ['gnosis-vpn', 'gas-market', 'hopr-tokens']) {
      const bundle = JSON.parse(
        await readFile(`examples/bundles/${other}.json`, 'utf8'),
      );
      assert.deepEqual(
        names(bundle).filter((name) => own.has(name)),
        [],
      );
    }
  });

  describe(
    'on contract-shaped logs',
    { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
    () => {
      let client: pg.Client;
      let raw: {
        queries: { slug: string; kind: string; sql: string }[];
        charts: Chart[];
      };
      const results = new Map<
        string,
        { table: string; columns: { name: string; type: ColumnType }[] }
      >();

      const rows = async (sql: string, values: unknown[] = []) =>
        (await client.query<Row>(sql, values)).rows;

      /** A chart's rows, as run.ts computes them. */
      const chart = async (key: string, vars: Record<string, string>) => {
        const { config, query } = raw.charts.find(
          (entry) => entry.key === key,
        )!;
        const { table, columns } = results.get(query)!;
        const relation = buildSql(
          { sql: `SELECT * FROM ${table}`, columns },
          parseSteps(config.steps),
          vars,
        );
        const { text, values } = expandChartSql(
          config.sql,
          relation.sql,
          vars,
          relation.values,
        );
        return rows(text, values);
      };
      const node = (key: string, address: string, range = 'all') =>
        chart(`hopr-node/${key}`, { node: `0x${address}`, range });
      const network = (key: string, range = 'all') =>
        chart(`hopr-network/${key}`, { range });
      const channel = (key: string, id: string, range = 'all') =>
        chart(`hopr-channel/${key}`, { channel: `0x${id}`, range });

      before(async () => {
        raw = await load();
        client = new pg.Client({ connectionString: adminUrl as string });
        await client.connect();
        await client.query(`SET timezone = 'UTC'`);
        await client.query(`
        CREATE TEMP TABLE log (block_number bigint, tx_index bigint, log_index bigint, address bytea,
          transaction_hash bytea, topics bytea, data bytea, removed boolean);
        CREATE TEMP TABLE block (number bigint, timestamp timestamptz)`);
        for (const [index, [days, logs]] of TRANSACTIONS.entries()) {
          const number = 1000 + index;
          await client.query(
            `INSERT INTO block VALUES ($1, now() - make_interval(secs => $2::float8 * 86400))`,
            [number, days],
          );
          for (const [at, [event, topics, data]] of logs.entries())
            await client.query(
              `INSERT INTO log VALUES ($1, 0, $2, decode($6, 'hex'), decode($3, 'hex'), ${expandEventTopics(`event_topic('${event}')`)} || decode($4, 'hex'), decode($5, 'hex'), FALSE)`,
              [
                number,
                at,
                word(number.toString(16)),
                topics,
                data,
                event === transfer ? WXHOPR : '00',
              ],
            );
        }
        // What a reorg removed does not count.
        await client.query(
          `INSERT INTO log SELECT block_number, tx_index, 9, address, transaction_hash, topics, data, TRUE FROM log WHERE block_number = 1005`,
        );
        const bundled = new Map(
          raw.queries.map((query) => [query.slug, query.sql]),
        );
        for (const query of raw.queries.filter(
          ({ kind }) => kind === 'query',
        )) {
          const compiled = await compile(query.sql, [], async (slug) => {
            const sql = bundled.get(slug);
            return sql === undefined
              ? builtinSource(slug)
              : {
                  slug,
                  versionId: slug,
                  sql,
                  parameters: [],
                  refreshSeconds: null,
                };
          });
          const table = `result_${query.slug.replaceAll('-', '_')}`;
          // Outside a refresh, {{since_block}} is 0.
          const sql = compiled.text.replace(/\$\d+/g, '0');
          await client.query(`CREATE TEMP TABLE ${table} AS ${sql}`);
          const { fields, rowCount } = await client.query(
            `SELECT * FROM ${table}`,
          );
          assert.ok(rowCount, `${query.slug} has rows`);
          results.set(query.slug, {
            table,
            columns: fields.map((field) => ({
              name: field.name,
              type: columnType(field.dataTypeID),
            })),
          });
        }
      });
      after(() => client?.end());

      it('reads each pair of events as one operation, with what it moved', async () => {
        const of = async (id: string) =>
          (await channel('events', id))
            .toReversed()
            .map((row) => [
              row.operation,
              Number(row.change),
              Number(row.balance),
            ]);
        assert.deepEqual(await of(X), [
          ['opened', 10, 10],
          ['funded', 5, 15],
          ['redeemed', -2, 13],
          // Started three times: only the first one counts.
          ['closing', 0, 13],
          ['closed', -13, 0],
          ['opened', 4, 4],
          ['redeemed', -1, 3],
          ['redeemed', -0.5, 2.5],
        ]);
        // Paid by tickets B redeemed from A's channel, not funded by B.
        assert.deepEqual(await of(Y), [
          ['opened', 5, 5],
          ['credited', 2, 7],
          ['credited', 1, 8],
          ['credited', 0.5, 8.5],
        ]);
        assert.deepEqual(await of(ORPHAN), []);
      });

      it('stores a closing once, and reads the same after an incremental refresh', async () => {
        const bundled = new Map(
          raw.queries.map((query) => [query.slug, query.sql]),
        );
        const sqlOf = async (slug: string, since: number, log?: string) =>
          (
            await compile(bundled.get(slug)!, [], async (name) => {
              const sql =
                name === 'hopr-channel-log' && log
                  ? `SELECT * FROM ${log}`
                  : bundled.get(name);
              return sql === undefined
                ? builtinSource(name)
                : {
                    slug: name,
                    versionId: name,
                    sql,
                    parameters: [],
                    refreshSeconds: null,
                  };
            })
          ).text.replace(/\$\d+/g, String(since));
        await client.query(
          `CREATE TEMP TABLE log_full AS ${await sqlOf('hopr-channel-log', 0)}`,
        );
        const closings = await rows(
          `SELECT block_number::int AS block FROM log_full WHERE channel_id = decode($1, 'hex') AND operation = 'closing'`,
          [X],
        );
        assert.equal(closings.length, 1, 'started three times, stored once');

        // From every block on, the first and the repeated closings included.
        const operations = async (log: string) =>
          `SELECT * FROM (${await sqlOf('hopr-channel-operations', 0, log)}) AS o`;
        const full = await operations('log_full');
        const first = Number(closings[0].block);
        for (const since of [first - 3, first, first + 1, first + 2, first + 3]) {
          await client.query(`DROP TABLE IF EXISTS log_refreshed`);
          await client.query(
            `CREATE TEMP TABLE log_refreshed AS
             SELECT * FROM log_full WHERE block_number < ${since}
             UNION ALL
             SELECT * FROM (${await sqlOf('hopr-channel-log', since)}) AS fresh WHERE block_number >= ${since}`,
          );
          const refreshed = await operations('log_refreshed');
          const different = await rows(
            `(${full} EXCEPT ALL ${refreshed}) UNION ALL (${refreshed} EXCEPT ALL ${full})`,
          );
          assert.deepEqual(different, [], `from block ${since}`);
        }
      });

      it('lists the active nodes that start a closing again', async () => {
        const list = async (range: string) =>
          (await network('repeated-closings', range)).map((row) => [
            row.node,
            Number(row.in_window),
            Number(row.channels),
            Math.round(
              (Date.now() - (row.active_at as Date).getTime()) / 86_400_000,
            ),
          ]);
        // D opened a channel 6 days ago, E redeemed a ticket 5 days ago. A also
        // repeated a closing, but last did anything 20 days ago.
        const D_ROW = [`0x${D}`, 2, 1, 6];
        assert.deepEqual(await list('all'), [D_ROW, [`0x${E}`, 1, 1, 5]]);
        assert.deepEqual(await list('30d'), [D_ROW, [`0x${E}`, 1, 1, 5]]);
        assert.deepEqual(await list('1d'), [D_ROW]);
        assert.deepEqual(
          await rows(
            `SELECT node, SUM(repeats)::int AS repeats, BOOL_OR(pending) AS pending
             FROM result_hopr_repeated_closings GROUP BY node ORDER BY node`,
          ),
          [
            { node: `0x${A}`, repeats: 2, pending: false },
            { node: `0x${D}`, repeats: 2, pending: true },
            { node: `0x${E}`, repeats: 1, pending: true },
          ],
        );
      });

      it('counts every channel of the network once', async () => {
        const one = async (key: string) =>
          Object.fromEntries(
            Object.entries((await network(key))[0]).map(([name, value]) => [
              name,
              Number(value),
            ]),
          );
        // X 2.5, Y 8.5, W 1 and D's busy one 800 are open; D's other and E's are closing.
        assert.deepEqual(await one('channels-open'), { channels: 4, ever: 7 });
        assert.deepEqual(await one('closing'), { closing: 2, balance: 2 });
        assert.deepEqual(await one('nodes-connected'), { nodes: 5, ever: 5 });
        assert.equal((await one('held')).held, 814);
        for (const range of ['7d', '30d', 'all'])
          assert.equal(
            Number((await network('open-over-time', range)).at(-1)!.open),
            4,
            range,
          );
        const sum = (list: Row[], column: string) =>
          list.reduce((total, row) => total + Number(row[column] ?? 0), 0);
        const funds = await network('funds');
        // Opened and funded: X 19, Y 5, Z 1, W 1 (opened again with what it
        // held), D 2,001, E 1. Closed: X 13, Z 1.
        assert.deepEqual(
          ['funded', 'redeemed', 'returned'].map((name) => sum(funds, name)),
          [2028, -1203.5, -14],
        );
        assert.equal(sum(await network('lifespans'), 'channels'), 2);
        const repeats = await network('repeats-over-time');
        assert.equal(sum(repeats, 'repeats'), 5);
        const nodes = await network('nodes');
        assert.deepEqual(
          nodes
            .filter((row) => row.node === `0x${B}`)
            .map((row) =>
              ['outgoing', 'incoming', 'held', 'redeemed'].map((name) =>
                Number(row[name]),
              ),
            ),
          [[1, 1, 8.5, 3.5]],
        );
        assert.equal(nodes.length, 5);
      });

      it('tells the openings of a channel apart', async () => {
        const list = await channel('openings', X);
        assert.deepEqual(
          list.map((row) => [
            Number(row.epoch),
            Math.round(Number(row.days)),
            Number(row.funded),
            Number(row.redeemed),
            Number(row.returned ?? 0),
          ]),
          [
            [2, 20, 4, 1.5, 0],
            [1, 61, 15, 2, 13],
          ],
        );
        const [row] = await rows(
          `SELECT status, openings::int, round(lifespan_days)::int AS days, funded::float8, redeemed::float8,
             redemptions::int, balance::float8, closed_at
           FROM result_hopr_channels WHERE channel = $1`,
          [`0x${X}`],
        );
        assert.deepEqual(row, {
          status: 'open',
          openings: 2,
          days: 61,
          funded: 19,
          redeemed: 3.5,
          redemptions: 3,
          balance: 2.5,
          closed_at: null,
        });
      });

      it('covers the whole life of a channel with over 1,000 operations', async () => {
        const events = await channel('events', BUSY);
        assert.equal(events.length, 1000);
        assert.ok(events.every((row) => row.transaction && row.block));
        assert.ok(events.every((row) => Number(row.change) === -1));

        const [opening, ...others] = await channel('openings', BUSY);
        assert.deepEqual(others, []);
        assert.deepEqual(
          [opening.days, opening.funded, opening.redeemed].map((value) =>
            Math.round(Number(value)),
          ),
          [30, 2000, 1200],
        );

        const total = (list: Row[], column: string) =>
          list.reduce((sum, row) => sum + Number(row[column] ?? 0), 0);
        const flows = await channel('flows', BUSY);
        assert.deepEqual(
          [total(flows, 'funded'), total(flows, 'redeemed')],
          [2000, -1200],
        );

        // Every balance shown is one the channel had, down from the first.
        const line = (await channel('balance', BUSY)).map((row) =>
          Number(row.balance),
        );
        assert.equal(line[0], 2000);
        assert.equal(line.at(-1), 800);
        assert.deepEqual(
          line,
          line.toSorted((a, b) => b - a),
        );
        const [kept] = await rows(
          `SELECT jsonb_array_length(operations) AS entries FROM result_hopr_channel_events WHERE channel = $1`,
          [`0x${BUSY}`],
        );
        assert.ok(Number(kept.entries) < 1010, `${kept.entries} entries`);
      });

      it('counts a channel once when the log lacks a closing', async () => {
        const [outgoing] = await node('open-outgoing', A);
        assert.equal(Number(outgoing.channels), 2, 'X and W');
        const last = (await node('open-over-time', A)).at(-1)!;
        const [incoming] = await node('open-incoming', A);
        assert.equal(Number(incoming.channels), 1, 'Y');
        assert.equal(Number(last.open), 3, 'both directions');
      });

      it('reads what a node did outside its channels', async () => {
        const list = await node('registrations', B);
        assert.deepEqual(
          list.map((row) => [row.operation, row.detail]).sort(),
          [
            ['announced', '/ip4/192.0.2.1/tcp/909'],
            ['joined Safe', `0x${SAFE}`],
            ['keys bound', 'key 42'],
          ],
        );
      });

      it('follows the Safe of a node', async () => {
        const [balance] = await node('safe-balance', B);
        assert.deepEqual(
          [Number(balance.balance), Number(balance.received)],
          [60, 100],
        );
        const [sharing] = await node('safe-sharing', B);
        assert.equal(Number(sharing.nodes), 2);
        assert.deepEqual(
          (await node('safe-nodes', B)).map((row) => [row.node, row.safe]),
          [
            [`0x${B}`, `0x${SAFE}`],
            [`0x${C}`, `0x${SAFE}`],
          ],
        );
        const flows = await node('safe-flows', B, '30d');
        assert.equal(Number(flows[0].balance), 100, 'before the window');
        assert.equal(Number(flows.at(-1)!.balance), 60);
        assert.equal(
          flows.reduce((total, row) => total + Number(row.sent ?? 0), 0),
          -40,
        );
        // A left it: nothing of the Safe is shown on it.
        assert.equal((await node('safe-balance', A))[0].balance, null);
        assert.deepEqual(await node('safe-nodes', A), []);
        assert.deepEqual(await node('safe-flows', A), []);
      });

      it('counts a node’s channels, churn and lifespans', async () => {
        const [outgoing] = await node('open-outgoing', B);
        assert.deepEqual(
          [Number(outgoing.channels), Number(outgoing.balance)],
          [1, 8.5],
        );
        const [incoming] = await node('open-incoming', B);
        assert.deepEqual(
          [Number(incoming.channels), Number(incoming.balance)],
          [1, 2.5],
        );
        // Of X, Y and Z in the last 30 days, Z closed; X's first opening was over.
        const [churn] = await node('churn', B, '30d');
        assert.deepEqual(
          [Number(churn.churn), Number(churn.closed)],
          [1 / 3, 1],
        );
        const [all] = await node('churn', B);
        assert.deepEqual([Number(all.churn), Number(all.closed)], [2 / 4, 2]);
        const [lifespan] = await node('lifespan', B);
        assert.equal(Math.round(Number(lifespan.average)), 33);
        const [recent] = await node('lifespan', B, '30d');
        assert.equal(Math.round(Number(recent.average)), 5);
        const [age] = await node('open-age', B);
        assert.equal(Math.round(Number(age.average)), 55);
        const lasted = await node('lifespans', B);
        assert.deepEqual(
          lasted.map((row) => Number(row.channels)),
          [0, 1, 0, 1, 0],
        );
      });

      it('ends its series on the present state', async () => {
        for (const range of ['7d', '30d', '90d', 'all']) {
          const last = (await node('open-over-time', B, range)).at(-1)!;
          assert.equal(Number(last.open), 2, range);
          const held = (await node('balance', B, range)).at(-1)!;
          assert.deepEqual(
            [Number(held.outgoing), Number(held.incoming)],
            [8.5, 2.5],
            range,
          );
          const balance = (await channel('balance', X, range)).at(-1)!;
          assert.equal(Number(balance.balance), 2.5, range);
        }
        // The window starts on what the channel held then: nothing, once closed.
        assert.equal(
          Number((await channel('balance', X, '30d'))[0].balance),
          0,
        );
        const sum = (list: Row[], column: string) =>
          list.reduce((total, row) => total + Number(row[column] ?? 0), 0);
        const changes = await node('open-over-time', B);
        assert.deepEqual(
          [sum(changes, 'opened'), sum(changes, 'closed')],
          [4, -2],
        );
        // The line is the running total of the bars, whatever came before.
        const recent = await node('open-over-time', B, '90d');
        for (const [index, row] of recent.entries()) {
          if (index === 0) continue;
          assert.equal(
            Number(row.open),
            Number(recent[index - 1].open) +
              Number(row.opened ?? 0) +
              Number(row.closed ?? 0),
          );
        }
        const tickets = await node('redeemed', B);
        assert.deepEqual(
          [sum(tickets, 'earned'), sum(tickets, 'paid')],
          [3.5, 0],
        );
        const flows = await channel('flows', X);
        assert.deepEqual(
          ['funded', 'credited', 'redeemed', 'returned'].map((key) =>
            sum(flows, key),
          ),
          [19, 0, -3.5, -13],
        );
      });

      it('shows the whole window, and nothing for one before the first event', async () => {
        const day = (ago: number) =>
          new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
        // X was opened 100 days ago: these ten days start two days before.
        const flows = await channel('flows', X, `${day(102)}..${day(93)}`);
        assert.deepEqual(
          flows.map((row) => Number(row.funded ?? 0)),
          [0, 0, 10, 0, 0, 0, 0, 0, 0, 0],
        );
        assert.deepEqual(await channel('flows', X, `${day(120)}..${day(110)}`), []);
        assert.deepEqual(await node('operations', B, `${day(300)}..${day(290)}`), []);
        // 8 days: the day the window starts in, up to today.
        assert.equal((await channel('flows', X, '7d')).length, 8);
      });

      it('draws every chart, also for an address the chain never saw', async () => {
        for (const { key, config } of raw.charts) {
          const [dashboard, name] = key.split('/');
          const run =
            dashboard === 'hopr-network'
              ? (chart: string, _: string, range?: string) =>
                  network(chart, range)
              : dashboard === 'hopr-node'
                ? node
                : channel;
          const known = dashboard === 'hopr-node' ? B : X;
          for (const range of ['7d', '90d', 'all', '2026-01-31..']) {
            const got = await run(name, known, range);
            if (got[0])
              for (const column of [
                config.encoding.x,
                ...((config.encoding.y as string[]) ?? []),
                ...((config.options.columns as string[]) ?? []),
              ])
                assert.ok(
                  column === undefined || (column as string) in got[0],
                  `${key} returns ${String(column)}`,
                );
            await run(
              name,
              dashboard === 'hopr-node' ? '99'.repeat(20) : '99'.repeat(32),
              range,
            );
          }
          assert.ok((await run(name, known)).length, `${key} has rows`);
        }
      });
    },
  );
});
