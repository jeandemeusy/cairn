/**
 * The gnosis-vpn bundle's volume pricing, on redemptions written out by hand:
 * its fragments are the real ones, over made-up channel events and oracle
 * updates. Skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Client } from 'pg';

import { compile, type FragmentSource } from '../lib/query/compile';
import { adminUrl } from './support';
import { builtinSource } from './builtin-source';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

type Oracle = { block: number; price?: number; probability?: number };
type Event = {
  event?: string;
  block: number;
  log?: number;
  index: number;
  balance: number;
};
type Priced = {
  block: number;
  win_probability: number;
  network_win_probability: number;
  hops: number | null;
  gigabytes: number;
};

const CLIENT = String.raw`'\x01'::bytea`;
const RELAY = String.raw`'\x02'::bytea`;
const EXIT = String.raw`'\x03'::bytea`;

const word = (tokens: number) =>
  `decode('${BigInt(Math.round(tokens * 1e9) * 1e9)
    .toString(16)
    .padStart(64, '0')}', 'hex')`;

/** The volume a winner at probability `p` stands for, in GB. */
const volume = (p: number, bytes = 170) => bytes / 2 ** 30 / p;

const close = (actual: number, expected: number, message?: string) =>
  assert.ok(
    Math.abs(actual - expected) <= Math.abs(expected) * 1e-9,
    `${message ?? ''} ${actual} is not ${expected}`,
  );

describe(
  'vpn volume',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let client: Client;
    let bundled: Map<string, string>;

    before(async () => {
      const bundle = JSON.parse(
        await readFile(
          path.join(root, 'examples', 'bundles', 'gnosis-vpn.json'),
          'utf8',
        ),
      ) as { queries: Array<{ slug: string; sql: string }> };
      bundled = new Map(bundle.queries.map(({ slug, sql }) => [slug, sql]));
      client = new Client({ connectionString: adminUrl as string });
      await client.connect();
    });
    after(() => client.end());

    const price = async (
      oracle: Oracle[],
      events: Event[],
      source = CLIENT,
    ): Promise<Priced[]> => {
      // Probabilities are given as numbers, so only their decoding is replaced.
      const updates = oracle.flatMap(({ block, price: value, probability }) => [
        ...(value === undefined
          ? []
          : [`(${block}, 0, 0, 'ticket-price', ${word(value)}, NULL::float8)`]),
        ...(probability === undefined
          ? []
          : [
              `(${block}, 0, 1, 'win-prob', NULL::bytea, ${probability}::float8)`,
            ]),
      ]);
      const stubs: Record<string, string> = {
        'vpn-nodes': `SELECT address FROM (VALUES (${RELAY}), (${EXIT})) AS n (address)`,
        'exit-addresses': `SELECT ${EXIT} AS address`,
        'oracle-updates': `SELECT * FROM (VALUES
          ${["(0, 0, 0, 'none', NULL::bytea, NULL::float8)", ...updates].join(', ')}
        ) AS o (block_number, tx_index, log_index, kind, value, probability)`,
        'win-probability': bundled
          .get('win-probability')!
          .replace('{{> decode-win-prob(value)}}', 'probability'),
        'channel-events': `SELECT * FROM (VALUES ${events
          .map(
            (e) =>
              `('\\xcc'::bytea, ${source}, ${RELAY}, '${e.event ?? 'ticket-redeemed'}', ${e.block}::bigint, now(), 0, ${e.log ?? 0}, 1, ${e.index}::bigint, ${word(e.balance)})`,
          )
          .join(', ')})
          AS e (channel_id, source, destination, event, block_number, block_time, tx_index, log_index, epoch, ticket_index, balance)`,
      };
      const compiled = await compile(
        `SELECT block::int, win_probability, network_win_probability, hops, gigabytes
           FROM {{> vpn-volume}} AS v ORDER BY block`,
        [],
        async (slug): Promise<FragmentSource | null> => {
          const sql = stubs[slug] ?? bundled.get(slug);
          return sql === undefined
            ? builtinSource(slug)
            : {
                slug,
                versionId: slug,
                sql,
                parameters: [],
                refreshSeconds: null,
              };
        },
        async () => 'text' as const,
      );
      return (await client.query<Priced>(compiled.text)).rows;
    };

    const opened = { event: 'opened', block: 10, index: 0, balance: 100 };
    const network = [{ block: 1, price: 0.001, probability: 0.01 }];

    it('prices a ticket at the oracle’s probability as 1/p packets', async () => {
      const [row] = await price(network, [
        opened,
        { block: 20, index: 90, balance: 99.9 },
      ]);
      close(row.win_probability, 0.01);
      close(row.gigabytes, volume(0.01));
    });

    it('counts a ticket that always wins as the one packet it paid for', async () => {
      const [row] = await price(network, [
        opened,
        { block: 20, index: 1, balance: 99.999 },
      ]);
      close(row.win_probability, 1);
      close(row.network_win_probability, 0.01);
      close(row.gigabytes, volume(1));
      assert.equal(row.hops, null, 'its value does not tell');
    });

    it('does not count a packet again for each relay after the first', async () => {
      const rows = await price(
        network,
        [
          opened,
          { block: 20, index: 90, balance: 99.8 },
          { block: 30, index: 150, balance: 99.5 },
        ],
        EXIT,
      );
      for (const row of rows) {
        close(row.win_probability, 0.01);
        close(row.gigabytes, volume(0.01, 1068));
      }
      assert.deepEqual(
        rows.map((row) => row.hops),
        [2, 3],
      );
    });

    it('uses the price and probability in force at each block', async () => {
      const rows = await price(
        [...network, { block: 25, price: 0.002, probability: 0.05 }],
        [
          opened,
          { block: 20, index: 90, balance: 99.9 },
          { block: 30, index: 150, balance: 99.86 },
        ],
      );
      close(rows[0].win_probability, 0.01);
      close(rows[1].win_probability, 0.05);
    });

    it('reads the amount once when the redemption also emits a balance decrease', async () => {
      const decreased = 'balance-decreased';
      const rows = await price(network, [
        opened,
        // The decrease before the index moves, then with it.
        { event: decreased, block: 20, index: 0, balance: 99.9 },
        { block: 20, log: 1, index: 90, balance: 99.9 },
        { event: decreased, block: 30, index: 150, balance: 99.8 },
        { block: 30, log: 1, index: 150, balance: 99.8 },
      ]);
      assert.deepEqual(
        rows.map((row) => row.block),
        [20, 30],
      );
      for (const row of rows) close(row.win_probability, 0.01);
    });

    it('takes no amount from a funding or a closure that shows a missed redemption', async () => {
      const rows = await price(network, [
        opened,
        { event: 'balance-increased', block: 20, index: 90, balance: 150 },
        { event: 'closed', block: 30, index: 150, balance: 0 },
      ]);
      assert.equal(rows.length, 2);
      for (const row of rows) {
        close(row.win_probability, 0.01);
        assert.equal(row.hops, null);
      }
    });

    it('falls back to the oracle’s probability without a price', async () => {
      const [row] = await price(
        [{ block: 1, probability: 0.01 }],
        [opened, { block: 20, index: 1, balance: 99.999 }],
      );
      close(row.win_probability, 0.01);
      close(row.gigabytes, volume(0.01));
    });

    it('gives no volume before the oracle’s first probability', async () => {
      const [row] = await price(
        [{ block: 1, price: 0.001 }],
        [opened, { block: 20, index: 1, balance: 99.999 }],
      );
      assert.equal(row.win_probability, 0);
      assert.equal(row.gigabytes, 0);
    });
  },
);
