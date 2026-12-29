/**
 * Stored fragments end to end, against real PostgreSQL databases: the gnosis-vpn
 * bundle on a generated Blokli index (fixtures/blokli-demo.sql), its fragments
 * stored in the application database and its queries read from there.
 * Skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Client } from 'pg';

import {
  adminUrl,
  context,
  cookieFrom,
  createDemoDatabases,
  request,
} from './support';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'correct horse battery staple';
const STORED = [
  'key-bindings',
  'vpn-nodes',
  'registry-entries',
  'exit-addresses',
  'channel-events',
  'win-probability',
  'ticket-price',
  'chain-head',
  'stake-safes',
];
// OutgoingChannelClosureInitiated(bytes32,bytes32)
const CLOSURE_INITIATED =
  '0061e8037197b4d91cf8add2a0736613459081f236d1c8ab58549ebbc330b4e3';
// The queries whose cost was channel-events, read over stored fragments only.
const DEPENDENTS = [
  'network-state',
  'vpn-traffic',
  'recent-redemptions',
  'exit-channel-redemptions',
  'exit-nodes',
];

type Json = Record<string, unknown>;

describe(
  'stored fragments',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let databases: Awaited<ReturnType<typeof createDemoDatabases>>;
    let cookie = '';
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      scheduler: typeof import('../lib/query/scheduler');
      store: typeof import('../lib/query/store');
      execute: typeof import('../lib/query/execute');
      fragments: typeof import('../lib/query/fragments');
      stored: typeof import('../lib/query/stored');
      fragmentsDb: typeof import('../lib/db/fragments');
      networks: typeof import('../lib/query/networks');
    };
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      bundles: typeof import('../app/api/v1/bundles/route');
      preview: typeof import('../app/api/v1/bundles/preview/route');
      queries: typeof import('../app/api/v1/queries/route');
      query: typeof import('../app/api/v1/queries/[slug]/route');
    };
    let fragmentsUrl = '';
    const network = () => lib.networks.networks()[0];

    const post = (
      handler: {
        POST: (request: Request, context: undefined) => Promise<Response>;
      },
      url: string,
      body: Json,
    ) => handler.POST(request('POST', url, { cookie, body }), undefined);

    /**
     * Rows a statement returns, in an order that does not matter. A sum of
     * floats depends on the order its rows are read in, which a stored table
     * does not keep, so fractions are compared to 12 significant digits.
     */
    const rowsOf = async (sql: string, options: { inline?: boolean } = {}) => {
      if (options.inline) delete process.env.APP_FRAGMENTS_DATABASE_URL;
      try {
        const shown = await lib.execute.preview(
          { sql, parameters: [] },
          {},
          [network()],
          1_000_000,
        );
        return shown.rows
          .map((row) =>
            JSON.stringify(row, (_key, value: unknown) =>
              typeof value === 'number' && !Number.isInteger(value)
                ? Number(value.toPrecision(12))
                : value,
            ),
          )
          .sort();
      } finally {
        process.env.APP_FRAGMENTS_DATABASE_URL = fragmentsUrl;
      }
    };

    const refresh = async (slug: string) => {
      const query = await lib.store.getQuery(slug);
      assert.ok(query, slug);
      return lib.fragments.refreshFragment({
        query,
        network: network(),
        trigger: 'editor',
      });
    };

    const result = async (slug: string) => {
      const { rows } = await (
        await lib.app.appDb()
      ).query<{
        table_name: string | null;
        watermark: string | null;
        row_count: string | null;
        finished_at: Date | null;
        attempt_status: string | null;
        attempt_error: string | null;
        inputs_hash: string | null;
        built_at: Date | null;
      }>(
        `SELECT r.table_name, r.watermark, r.row_count, r.finished_at,
                r.attempt_status, r.attempt_error, r.inputs_hash, r.built_at
         FROM query_results r
         JOIN queries q ON q.current_version_id = r.query_version_id
         WHERE q.slug = $1 AND r.network = 'jura'`,
        [slug],
      );
      return rows[0];
    };

    const onSource = async <T>(work: (client: Client) => Promise<T>) => {
      const client = new Client({
        connectionString: databases.adminUrl('jura'),
      });
      await client.connect();
      try {
        return await work(client);
      } finally {
        await client.end();
      }
    };

    const onApp = async <T>(work: (client: Client) => Promise<T>) => {
      const url = new URL(databases.appUrl);
      const connection = new URL(adminUrl as string);
      connection.pathname = url.pathname;
      const client = new Client({ connectionString: connection.toString() });
      await client.connect();
      try {
        return await work(client);
      } finally {
        await client.end();
      }
    };

    const asApp = async <T>(work: (client: Client) => Promise<T>) => {
      const client = new Client({ connectionString: databases.appUrl });
      await client.connect();
      try {
        return await work(client);
      } finally {
        await client.end();
      }
    };

    before(async () => {
      databases = await createDemoDatabases('cairn_sf', [
        { id: 'jura', seed: 'jura', clients: 60, head: 46_000_000 },
      ]);
      fragmentsUrl = databases.fragmentsUrl;
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_FRAGMENTS_DATABASE_URL = fragmentsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.networks[0].url },
      ]);
      const password = await import('../lib/auth/password');
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await password.hashPassword(PASSWORD);
      lib = {
        app: await import('../lib/db/app'),
        runner: await import('../lib/query/runner'),
        scheduler: await import('../lib/query/scheduler'),
        store: await import('../lib/query/store'),
        execute: await import('../lib/query/execute'),
        fragments: await import('../lib/query/fragments'),
        stored: await import('../lib/query/stored'),
        fragmentsDb: await import('../lib/db/fragments'),
        networks: await import('../lib/query/networks'),
      };
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        bundles: await import('../app/api/v1/bundles/route'),
        preview: await import('../app/api/v1/bundles/preview/route'),
        queries: await import('../app/api/v1/queries/route'),
        query: await import('../app/api/v1/queries/[slug]/route'),
      };
      cookie = cookieFrom(
        await routes.login.POST(
          request('POST', '/api/v1/auth/login', {
            body: { password: PASSWORD },
          }),
          undefined,
        ),
      );
      const bundle = JSON.parse(
        await readFile(
          path.join(root, 'examples', 'bundles', 'gnosis-vpn.json'),
          'utf8',
        ),
      ) as Json;
      const shown = await post(routes.preview, '/api/v1/bundles/preview', {
        bundle,
      });
      const { plan } = (await shown.json()) as { plan: { digest: string } };
      const installed = await post(routes.bundles, '/api/v1/bundles', {
        bundle,
        digest: plan.digest,
      });
      assert.equal(installed.status, 200, await installed.clone().text());
    });

    after(async () => {
      await lib?.scheduler.releaseLeadership();
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    describe('before anything is stored', () => {
      it('runs every dependent on the data source, inlined', async () => {
        for (const slug of DEPENDENTS) {
          const query = await lib.store.getQuery(slug);
          const prepared = await lib.execute.prepare(
            query!.current!,
            {},
            network(),
          );
          assert.equal(prepared.runOn.id, 'jura', slug);
          assert.deepEqual(prepared.compiled.stored, [], slug);
        }
      });

      it('lists the bundle’s scheduled fragments as the ones to store', async () => {
        const scheduled: string[] = [];
        for (const query of await lib.store.listQueries({
          audience: 'editor',
          kind: 'fragment',
        })) {
          if (query.refreshSeconds !== null) scheduled.push(query.slug);
        }
        assert.deepEqual(scheduled.sort(), [...STORED].sort());
      });
    });

    // What every dependent returns when everything is computed from the log.
    const inline = new Map<string, string[]>();

    describe('storing', () => {
      it('records what the dependents return from the data source', async () => {
        for (const slug of DEPENDENTS) {
          const query = await lib.store.getQuery(slug);
          inline.set(slug, await rowsOf(query!.current!.sql));
          assert.ok(
            slug === 'network-state' || inline.get(slug)!.length > 0,
            `${slug} has rows to compare`,
          );
        }
      });

      it('builds each scheduled fragment into a table of its own, in full', async () => {
        for (const slug of STORED) {
          const run = await refresh(slug);
          assert.equal(run.incremental, false, slug);
          const stored = await result(slug);
          assert.match(stored.table_name ?? '', /^f_[0-9a-z]+_[0-9a-f]{8}$/);
          assert.equal(stored.attempt_status, 'succeeded', slug);
          assert.equal(Number(stored.row_count), run.rowCount, slug);
        }
        assert.ok(
          Number((await result('channel-events')).row_count) > 100,
          'the demo network has channel events',
        );
        assert.ok(
          (await result('channel-events')).watermark,
          'channel-events keeps the block it has read to',
        );
        assert.equal((await result('key-bindings')).watermark, null);
      });

      it('lets the fragments role read the stored tables and nothing else', async () => {
        const client = new Client({ connectionString: fragmentsUrl });
        await client.connect();
        try {
          const table = (await result('channel-events')).table_name;
          const { rows } = await client.query(
            `SELECT count(*)::int AS n FROM fragments.${table}`,
          );
          assert.ok(rows[0].n > 0);
          await assert.rejects(
            client.query('SELECT * FROM users'),
            /permission denied/,
          );
          await assert.rejects(
            client.query('SELECT * FROM query_results'),
            /permission denied/,
          );
          await assert.rejects(
            client.query(`SELECT * FROM results.${table}`),
            /permission denied|does not exist/,
          );
        } finally {
          await client.end();
        }
      });

      it('grants the fragments role on many tables at once without failing', async () => {
        for (let round = 0; round < 4; round += 1) {
          const tables = Array.from(
            { length: 12 },
            (_, index) =>
              `f_race${round}x${index}_${'0'.repeat(7)}${index.toString(16)}`,
          );
          // As the app role, which owns what it stores and so can grant on it.
          await asApp(async (client) => {
            for (const table of tables) {
              await client.query(
                `CREATE TABLE fragments.${table} AS SELECT 1 AS n`,
              );
            }
          });
          const settled = await Promise.allSettled(
            tables.map((table) => lib.fragmentsDb.grantFragment(table)),
          );
          const failed = settled.filter(
            (outcome) => outcome.status === 'rejected',
          );
          assert.equal(
            failed.length,
            0,
            failed
              .map((outcome) =>
                String((outcome as PromiseRejectedResult).reason),
              )
              .join('; '),
          );
          const reader = new Client({ connectionString: fragmentsUrl });
          await reader.connect();
          try {
            for (const table of tables) {
              const { rows } = await reader.query(
                `SELECT count(*)::int AS n FROM fragments.${table}`,
              );
              assert.equal(rows[0].n, 1, table);
            }
          } finally {
            await reader.end();
          }
          await asApp(async (client) => {
            for (const table of tables) {
              await client.query(`DROP TABLE fragments.${table}`);
            }
          });
        }
      });

      it('reads stored tables for the queries over them, on the stored fragments', async () => {
        for (const slug of DEPENDENTS) {
          const query = await lib.store.getQuery(slug);
          const prepared = await lib.execute.prepare(
            query!.current!,
            {},
            network(),
          );
          assert.equal(prepared.runOn.id, 'fragments', slug);
          assert.ok(prepared.compiled.stored.length > 0, slug);
          assert.doesNotMatch(prepared.compiled.text, /\bFROM log\b/, slug);
          assert.doesNotMatch(prepared.compiled.text, /chain_info/, slug);
        }
      });

      it('keeps a query that also reads the data source on the data source', async () => {
        const query = await lib.store.getQuery('curvy-exit-earnings');
        const prepared = await lib.execute.prepare(
          query!.current!,
          {},
          network(),
        );
        assert.equal(prepared.runOn.id, 'jura');
      });

      it('returns what the data source returns', async () => {
        for (const slug of DEPENDENTS) {
          const query = await lib.store.getQuery(slug);
          assert.deepEqual(
            await rowsOf(query!.current!.sql),
            inline.get(slug),
            `${slug} over stored fragments`,
          );
        }
      });

      it('makes the queries over a fragment stale when it is refreshed', async () => {
        const query = await lib.store.getQuery('recent-redemptions');
        const before = (
          await lib.execute.prepare(query!.current!, {}, network())
        ).inputsHash;
        await refresh('channel-events');
        const after = (
          await lib.execute.prepare(query!.current!, {}, network())
        ).inputsHash;
        assert.notEqual(before, after);
        // And an unrelated one's fingerprint is what it was.
        const other = await lib.store.getQuery('curvy-exit-earnings');
        const once = (await lib.execute.prepare(other!.current!, {}, network()))
          .inputsHash;
        await refresh('channel-events');
        const twice = (
          await lib.execute.prepare(other!.current!, {}, network())
        ).inputsHash;
        assert.equal(once, twice);
      });
    });

    describe('refreshing from a block', () => {
      const channelEvents = 'SELECT * FROM {{> channel-events}} AS e';

      it('reads only from a margin below the highest stored block, and matches a full read', async () => {
        const watermark = Number((await result('channel-events')).watermark);
        // The demo data is generated relative to the clock, so how far the
        // newest event of the most common kind sits below the highest block
        // changes with the hour, and can be more than the margin. Put one at
        // the highest block, and read it into the stored rows, so there is
        // always a stored row inside the margin to remove.
        await onSource((client) =>
          client.query(
            `INSERT INTO log (block_number, tx_index, log_index, address, topics, data)
             SELECT $1, tx_index, 1000000, address, topics, data FROM log
             WHERE substring(topics from 1 for 4) = (
                     SELECT substring(topics from 1 for 4) FROM log
                     WHERE substring(topics from 33 for 1) IS NOT NULL
                     GROUP BY 1 ORDER BY count(*) DESC LIMIT 1)
             ORDER BY block_number DESC LIMIT 1`,
            [watermark],
          ),
        );
        await refresh('channel-events');
        const first = await result('channel-events');
        assert.equal(Number(first.watermark), watermark);
        await onSource(async (client) => {
          // A row inside the margin that a reorganization removed, a row far
          // below it that was removed too, and newer events.
          const removed = await client.query(
            `UPDATE log SET removed = TRUE WHERE id = (
               SELECT id FROM log WHERE block_number >= $1
                 AND substring(topics from 1 for 4) = (
                   SELECT substring(topics from 1 for 4) FROM log
                   WHERE substring(topics from 33 for 1) IS NOT NULL
                   GROUP BY 1 ORDER BY count(*) DESC LIMIT 1)
               ORDER BY block_number DESC LIMIT 1)`,
            [watermark - 500],
          );
          assert.equal(
            removed.rowCount,
            1,
            'a row inside the margin was removed',
          );
          await client.query(
            `INSERT INTO log (block_number, tx_index, log_index, address, topics, data)
             SELECT block_number + 100000, tx_index, log_index, address, topics, data
             FROM log WHERE removed = FALSE AND block_number >= $1`,
            [watermark - 2_000],
          );
        });
        const run = await refresh('channel-events');
        assert.equal(run.incremental, true);
        const after = await result('channel-events');
        assert.equal(
          after.table_name,
          first.table_name,
          'the same table, merged in place',
        );
        assert.ok(Number(after.watermark) > watermark);
        assert.deepEqual(
          await rowsOf(channelEvents),
          await rowsOf(channelEvents, { inline: true }),
        );
      });

      it('does not repair a row below the margin until the next full rebuild', async () => {
        const stored = await result('channel-events');
        const old = await onSource(async (client) => {
          const { rows } = await client.query<{
            id: number;
            block_number: string;
          }>(
            `UPDATE log SET removed = TRUE WHERE id = (
               SELECT id FROM log WHERE block_number < $1 AND removed = FALSE
                 AND substring(topics from 1 for 32) IN (
                   SELECT substring(topics from 1 for 32) FROM log
                   GROUP BY 1 ORDER BY count(*) DESC LIMIT 1)
               ORDER BY block_number LIMIT 1)
             RETURNING id, block_number`,
            [Number(stored.watermark) - 10_000],
          );
          return rows[0];
        });
        assert.ok(old, 'found an old row to remove');
        const before = await rowsOf(channelEvents);
        await refresh('channel-events');
        assert.deepEqual(
          await rowsOf(channelEvents),
          before,
          'the incremental refresh left it',
        );
        assert.notDeepEqual(
          await rowsOf(channelEvents, { inline: true }),
          before,
          'a full read no longer has it',
        );

        // Due for its daily rebuild: the next refresh reads everything.
        await onApp((client) =>
          client.query(
            `UPDATE query_results SET built_at = now() - interval '2 days'
             WHERE id = (SELECT r.id FROM query_results r
                         JOIN queries q ON q.current_version_id = r.query_version_id
                         WHERE q.slug = 'channel-events')`,
          ),
        );
        const run = await refresh('channel-events');
        assert.equal(run.incremental, false);
        assert.notEqual(
          (await result('channel-events')).table_name,
          stored.table_name,
        );
        assert.deepEqual(
          await rowsOf(channelEvents),
          await rowsOf(channelEvents, { inline: true }),
        );
      });

      it('rebuilds in full when the SQL changes', async () => {
        const query = await lib.store.getQuery('channel-events');
        const saved = await (
          await import('../app/api/v1/queries/[slug]/versions/route')
        ).POST(
          request('POST', '/api/v1/queries/channel-events/versions', {
            cookie,
            body: { sql: `${query!.current!.sql}\n-- touched`, parameters: [] },
          }),
          context({ slug: 'channel-events' }),
        );
        assert.equal(saved.status, 201, await saved.clone().text());
        const run = await refresh('channel-events');
        assert.equal(
          run.incremental,
          false,
          'a new version has nothing stored to continue',
        );
      });
    });

    describe('closings started again', () => {
      it('keeps the first closing of a channel only, and every figure', async () => {
        const inline = { inline: true };
        const figures = () =>
          Promise.all(
            [
              'SELECT * FROM {{> vpn-redemptions}} AS r',
              'SELECT * FROM {{> exit-channel-flows}} AS f',
            ].map((sql) => rowsOf(sql, inline)),
          );
        const before = await figures();
        const [channel] = (
          await rowsOf(
            `SELECT encode(channel_id, 'hex') FROM (
               SELECT DISTINCT ON (channel_id) channel_id, status
                 FROM {{> channel-events}} AS e
                ORDER BY channel_id, block_number DESC, tx_index DESC, log_index DESC
             ) AS latest WHERE status = 1`,
            inline,
          )
        ).map((row) => (JSON.parse(row) as string[])[0]);
        assert.ok(channel, 'an open channel');
        // Three closings in a row, each with the state the channel was left in.
        await onSource((client) =>
          client.query(
            `INSERT INTO log (block_number, tx_index, log_index, address, topics, data)
             SELECT block_number, tx_index, 2000000 + n, address,
                    decode($1 || $2, 'hex'), set_byte(data, 6, 2)
               FROM (SELECT * FROM log
                      WHERE substring(topics from 33 for 32) = decode($2, 'hex')
                        AND NOT removed AND octet_length(data) = 32
                      ORDER BY block_number DESC, tx_index DESC, log_index DESC LIMIT 1) AS last,
                    generate_series(1, 3) AS n`,
            [CLOSURE_INITIATED, channel],
          ),
        );
        try {
          assert.deepEqual(
            await rowsOf(
              `SELECT log_index FROM {{> channel-events}} AS e
                WHERE event = 'closure-initiated' AND log_index > 2000000`,
              inline,
            ),
            ['["2000001"]'],
          );
          assert.deepEqual(await figures(), before);
        } finally {
          await onSource((client) =>
            client.query('DELETE FROM log WHERE log_index > 2000000'),
          );
        }
      });
    });

    describe('VPN volume', () => {
      it('takes the same amounts from the VPN redemptions as from the channel flows', async () => {
        const amounts = await rowsOf(
          `SELECT time, {{> hex(payer)}} AS source, {{> hex(relay)}} AS destination, amount
             FROM {{> vpn-redemptions}} AS r WHERE direction = 'upstream' AND amount IS NOT NULL`,
        );
        // Tests above add redemption events that redeem nothing.
        const flows = await rowsOf(
          `SELECT f.* FROM {{> exit-channel-flows}} AS f
             JOIN {{> vpn-clients}} AS c ON {{> hex(c.client)}} = f.source
            WHERE f.amount > 0`,
        );
        assert.ok(amounts.length > 0);
        assert.deepEqual(amounts, flows);
      });

      it('shows a client that issues tickets at its own winning probability', async () => {
        // The demo's fortieth client issues at 1; the others at the oracle's.
        const rows = (
          await rowsOf(
            `SELECT COUNT(DISTINCT payer)::int AS clients,
                    ROUND(win_probability::numeric, 6) = ROUND(network_win_probability::numeric, 6) AS network
               FROM {{> vpn-volume}} AS v
              WHERE direction = 'upstream' AND network_win_probability BETWEEN 0.01 AND 0.99
              GROUP BY 2`,
          )
        ).map((row) => JSON.parse(row) as unknown[]);
        const own = rows.find((row) => row[1] === false);
        assert.equal(own?.[0], 1);
        assert.ok(Number(rows.find((row) => row[1] === true)?.[0]) > 1);
      });
    });

    describe('when something goes wrong', () => {
      it('keeps serving the last stored rows when a refresh fails, and says why', async () => {
        const before = await result('channel-events');
        const dependents = await rowsOf(
          'SELECT * FROM {{> channel-events}} AS e',
        );
        await onSource((client) =>
          client.query('REVOKE SELECT ON log FROM cairn_sf_ro'),
        );
        try {
          await assert.rejects(refresh('channel-events'));
        } finally {
          await onSource((client) =>
            client.query('GRANT SELECT ON log TO cairn_sf_ro'),
          );
        }
        const after = await result('channel-events');
        assert.equal(after.attempt_status, 'failed');
        assert.match(after.attempt_error ?? '', /permission denied/);
        assert.equal(after.table_name, before.table_name);
        assert.equal(after.row_count, before.row_count);
        assert.equal(after.inputs_hash, before.inputs_hash);
        assert.deepEqual(
          await rowsOf('SELECT * FROM {{> channel-events}} AS e'),
          dependents,
        );
        const leftover = await onApp((client) =>
          client.query(
            `SELECT count(*)::int AS n FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'fragments' AND c.relname LIKE 's\\_%'`,
          ),
        );
        assert.equal(
          leftover.rows[0].n,
          0,
          'no half-written staging table is left',
        );
      });

      it('runs a query on the data source when its stored table is missing', async () => {
        const query = await lib.store.getQuery('recent-redemptions');
        const table = (await result('channel-events')).table_name;
        await onApp((client) =>
          client.query(`ALTER TABLE fragments.${table} RENAME TO lost`),
        );
        try {
          const shown = await lib.execute.preview(
            query!.current!,
            {},
            [network()],
            1_000_000,
          );
          assert.ok(shown.rowCount > 0);
        } finally {
          await onApp((client) =>
            client.query(`ALTER TABLE fragments.lost RENAME TO ${table}`),
          );
        }
      });

      it('rebuilds a table that was dropped by hand', async () => {
        const table = (await result('channel-events')).table_name;
        await onApp((client) =>
          client.query(`ALTER TABLE fragments.${table} RENAME TO lost`),
        );
        try {
          const run = await refresh('channel-events');
          assert.equal(run.incremental, false);
        } finally {
          await onApp((client) =>
            client.query('DROP TABLE IF EXISTS fragments.lost'),
          );
        }
        assert.deepEqual(
          await rowsOf('SELECT * FROM {{> channel-events}} AS e'),
          await rowsOf('SELECT * FROM {{> channel-events}} AS e', {
            inline: true,
          }),
        );
      });

      it('stays on the data source without APP_FRAGMENTS_DATABASE_URL', async () => {
        const query = await lib.store.getQuery('vpn-traffic');
        delete process.env.APP_FRAGMENTS_DATABASE_URL;
        try {
          const prepared = await lib.execute.prepare(
            query!.current!,
            {},
            network(),
          );
          assert.equal(prepared.runOn.id, 'jura');
          assert.deepEqual(prepared.compiled.stored, []);
        } finally {
          process.env.APP_FRAGMENTS_DATABASE_URL = fragmentsUrl;
        }
      });
    });

    describe('the stored fragments connection', () => {
      it('is refused when its role could read more than the fragments', async () => {
        await onApp((client) =>
          client.query('GRANT SELECT ON users TO cairn_sf_fragments'),
        );
        await lib.runner.closeQueryPools();
        try {
          await assert.rejects(
            lib.runner.runReadOnly({
              network: lib.fragmentsDb.fragmentsNetwork(),
              text: 'SELECT 1',
              values: [],
              rowLimit: 1,
            }),
            /can do more than read them/,
          );
        } finally {
          await onApp((client) =>
            client.query('REVOKE SELECT ON users FROM cairn_sf_fragments'),
          );
          await lib.runner.closeQueryPools();
        }
        const ok = await lib.runner.runReadOnly({
          network: lib.fragmentsDb.fragmentsNetwork(),
          text: 'SELECT 1 AS one',
          values: [],
          rowLimit: 1,
        });
        assert.equal(ok.rowCount, 1);
      });

      it('is refused when it logs in as the app’s own role', async () => {
        lib.fragmentsDb.forgetFragmentsRole();
        const own = process.env.APP_FRAGMENTS_DATABASE_URL;
        process.env.APP_FRAGMENTS_DATABASE_URL = databases.appUrl;
        try {
          await assert.rejects(
            lib.fragmentsDb.fragmentsRole(),
            /same role as APP_DATABASE_URL/,
          );
        } finally {
          process.env.APP_FRAGMENTS_DATABASE_URL = own;
          lib.fragmentsDb.forgetFragmentsRole();
        }
      });

      it('cannot be made to write: a statement over it is read only', async () => {
        await assert.rejects(
          lib.runner.runReadOnly({
            network: lib.fragmentsDb.fragmentsNetwork(),
            text: 'SELECT 1; DROP TABLE users',
            values: [],
            rowLimit: 1,
          }),
        );
      });
    });

    describe('scheduling', () => {
      it('stores the fragments first and reruns the queries over them in the same pass, once', async () => {
        await onApp((client) => client.query('DELETE FROM query_results'));
        await lib.scheduler.runSchedulerOnce();
        for (const slug of STORED) {
          assert.equal((await result(slug))?.attempt_status, 'succeeded', slug);
        }
        const fingerprints = new Map<string, string | null>();
        for (const slug of DEPENDENTS) {
          const stored = await result(slug);
          assert.equal(stored?.attempt_status, 'succeeded', slug);
          const query = await lib.store.getQuery(slug);
          const prepared = await lib.execute.prepare(
            query!.current!,
            {},
            network(),
          );
          assert.equal(prepared.runOn.id, 'fragments', slug);
          assert.equal(
            stored.inputs_hash,
            prepared.inputsHash,
            `${slug} is current`,
          );
          fingerprints.set(slug, stored.attempt_status);
        }
        // Nothing is due now: a second pass changes nothing.
        const before = await onApp((client) =>
          client.query('SELECT id, finished_at FROM query_results ORDER BY id'),
        );
        await lib.scheduler.runSchedulerOnce();
        const after = await onApp((client) =>
          client.query('SELECT id, finished_at FROM query_results ORDER BY id'),
        );
        assert.deepEqual(after.rows, before.rows);
      });

      it('reruns the queries over a fragment when it is refreshed', async () => {
        const before = await result('recent-redemptions');
        await refresh('channel-events');
        await lib.scheduler.runSchedulerOnce();
        const after = await result('recent-redemptions');
        assert.ok(after.finished_at! > before.finished_at!);
        const other = await result('relay-options');
        assert.ok(other, 'the others ran in the first pass');
      });
    });

    describe('fragment sources', () => {
      it('stores a fragment only where the queries reading it run', async () => {
        const original = process.env.DATA_SOURCES;
        const sources = JSON.parse(original!) as Array<Record<string, string>>;
        // A second source, so that a query can be limited to one of them.
        process.env.DATA_SOURCES = JSON.stringify([
          ...sources,
          { ...sources[0], id: 'other', label: 'Other' },
        ]);
        try {
          const fragment = await post(routes.queries, '/api/v1/queries', {
            slug: 'only-on-jura',
            title: 'Only on Jura',
            kind: 'fragment',
            sql: 'SELECT 1 AS n',
          });
          assert.equal(
            fragment.status,
            201,
            JSON.stringify(await fragment.clone().json()),
          );
          const reader = await post(routes.queries, '/api/v1/queries', {
            slug: 'reads-only-on-jura',
            title: 'Reads it',
            kind: 'query',
            networks: ['jura'],
            sql: 'SELECT n FROM {{> only-on-jura}} AS f',
          });
          assert.equal(
            reader.status,
            201,
            JSON.stringify(await reader.clone().json()),
          );
          const { fragmentSources } =
            await import('../lib/query/fragment-readers');
          const map = await fragmentSources();
          assert.deepEqual(map.get('only-on-jura'), ['jura']);
          // A fragment nothing reads keeps every source.
          assert.equal(map.has('never-read'), false);
        } finally {
          process.env.DATA_SOURCES = original;
        }
      });
    });

    describe('editing', () => {
      it('refuses to schedule a fragment that takes arguments or is an expression', async () => {
        const created = await post(routes.queries, '/api/v1/queries', {
          slug: 'bad-stored',
          title: 'Bad',
          kind: 'fragment',
          refreshSeconds: 3600,
          sql: 'SELECT {{$x = 1}} AS n',
        });
        assert.equal(created.status, 400);
        assert.match(
          JSON.stringify(await created.json()),
          /takes no parameters or arguments/,
        );
        const expression = await post(routes.queries, '/api/v1/queries', {
          slug: 'bad-expression',
          title: 'Bad',
          kind: 'fragment',
          refreshSeconds: 3600,
          sql: "'0x' || encode(x, 'hex')",
        });
        assert.equal(expression.status, 400);
        assert.match(
          JSON.stringify(await expression.json()),
          /must be a query/,
        );
      });

      it('shows an editor where a fragment’s stored rows stand', async () => {
        const shown = await (
          await import('../app/api/v1/queries/[slug]/route')
        ).GET(
          request('GET', '/api/v1/queries/channel-events', { cookie }),
          context({ slug: 'channel-events' }),
        );
        const { stored } = (await shown.json()) as {
          stored: Array<{
            network: string;
            status: string;
            rowCount: number;
            watermark: number;
            lastError: string | null;
          }>;
        };
        assert.equal(stored.length, 1);
        assert.equal(stored[0].network, 'jura');
        assert.equal(stored[0].status, 'ready');
        assert.ok(stored[0].rowCount > 0 && stored[0].watermark > 0);

        const anonymous = await (
          await import('../app/api/v1/queries/[slug]/route')
        ).GET(
          request('GET', '/api/v1/queries/channel-events'),
          context({ slug: 'channel-events' }),
        );
        assert.equal(anonymous.status, 404, 'a private fragment is not shown');
      });

      it('schedules an unscheduled fragment through the query route', async () => {
        const made = await post(routes.queries, '/api/v1/queries', {
          slug: 'one-row',
          title: 'One row',
          kind: 'fragment',
          sql: 'SELECT 1 AS n',
        });
        assert.equal(made.status, 201);
        const patched = await routes.query.PATCH(
          request('PATCH', '/api/v1/queries/one-row', {
            cookie,
            body: { refreshSeconds: 120 },
          }),
          context({ slug: 'one-row' }),
        );
        assert.equal(patched.status, 200, await patched.clone().text());
        assert.equal(
          (await lib.store.getQuery('one-row'))?.refreshSeconds,
          120,
        );
      });

      it('rebuilds a fragment in full on request, ignoring its watermark', async () => {
        const listed = async () => {
          const response = await (
            await import('../app/api/v1/runs/stored/route')
          ).GET(request('GET', '/api/v1/runs/stored', { cookie }), undefined);
          assert.equal(response.status, 200);
          const { stored } = (await response.json()) as {
            stored: Array<{
              id: string;
              slug: string;
              kind: string;
              rowCount: number | null;
              builtAt: string | null;
              refresh: string | null;
            }>;
          };
          const entry = stored.find((item) => item.slug === 'channel-events');
          assert.ok(entry, 'the stored fragment is listed');
          return entry;
        };
        const rebuild = (body: Json, signedIn = true) =>
          import('../app/api/v1/runs/rebuild/route').then((handler) =>
            handler.POST(
              request('POST', '/api/v1/runs/rebuild', {
                cookie: signedIn ? cookie : undefined,
                body,
              }),
              undefined,
            ),
          );

        const channelEvents = 'SELECT * FROM {{> channel-events}} AS e';
        const incremental = await refresh('channel-events');
        assert.equal(incremental.incremental, true);
        const before = await result('channel-events');
        const entry = await listed();
        assert.equal(entry.kind, 'fragment');
        assert.equal(entry.refresh, 'incremental');
        assert.equal(entry.rowCount, Number(before.row_count));

        assert.equal((await rebuild({ id: entry.id }, false)).status, 401);
        assert.equal((await rebuild({ id: 'nope' })).status, 400);

        const done = await rebuild({ id: entry.id });
        assert.equal(done.status, 200, await done.clone().text());
        const after = await result('channel-events');
        assert.notEqual(
          after.table_name,
          before.table_name,
          'a new table, not a merge into the stored one',
        );
        assert.ok(after.built_at && before.built_at);
        assert.ok(after.built_at > before.built_at);
        assert.equal(Number(after.row_count), Number(before.row_count));
        assert.equal((await listed()).refresh, 'full');
        assert.deepEqual(
          await rowsOf(channelEvents),
          await rowsOf(channelEvents, { inline: true }),
        );
      });
    });
  },
);
