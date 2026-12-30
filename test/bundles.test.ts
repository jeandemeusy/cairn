/**
 * Bundles end to end: import the example bundle, import it again, export a
 * dashboard and read it back, and refuse to overwrite what came from
 * elsewhere. Against real PostgreSQL; skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  adminUrl,
  context,
  cookieFrom,
  createTestDatabases,
  request,
} from './support';
import { fragmentsNamed, listsNamed } from '../lib/bundles/format';
import { finalizeConfig, type VisualizationConfig, type VisualizationType } from '../lib/viz/config';
import { expandEventTopics } from '../lib/query/event-topic';
import { Client } from 'pg';

it('recognizes lists read as labeled entries for bundle dependencies', () => {
  assert.deepEqual(listsNamed("SELECT {{list:exits:names}} -- {{list:ignored:names}}\n WHERE 'x' = ANY({{list:regions:values}})"), ['exits', 'regions']);
});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'correct horse battery staple';

type Json = Record<string, unknown>;
type Report = { created: string[]; updated: string[]; unchanged: string[] };
type Plan = {
  items: Array<{
    kind: string;
    name: string;
    action: string;
    reason?: string;
    localEdit?: boolean;
    onlyHere?: boolean;
    changes?: Array<{ field: string; before: string; after: string }>;
    sql?: { before: string | null; after: string };
  }>;
  conflicts: number;
  otherDashboards?: { count: number; items: Plan['items'] };
};
type Retirement = {
  archive: Array<{ kind: string; name: string }>;
  keep: Array<{ kind: string; name: string; reason?: string }>;
};

async function body<T = Json>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

describe(
  'bundles',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let cookie = '';
    let writableUrl = '';
    let example: Json;
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      bundles: typeof import('../app/api/v1/bundles/route');
      bundle: typeof import('../app/api/v1/bundles/[name]/route');
      preview: typeof import('../app/api/v1/bundles/preview/route');
      chart: typeof import('../app/api/v1/visualizations/preview/route');
      exported: typeof import('../app/api/v1/dashboards/[slug]/bundle/route');
      queries: typeof import('../app/api/v1/queries/route');
      versions: typeof import('../app/api/v1/queries/[slug]/versions/route');
      run: typeof import('../app/api/v1/queries/[slug]/run/route');
    };
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      fetch: typeof import('../lib/bundles/fetch');
    };

    const post = async (
      handler: {
        POST: (request: Request, context: undefined) => Promise<Response>;
      },
      path: string,
      payload: Json,
    ) =>
      handler.POST(request('POST', path, { cookie, body: payload }), undefined);

    /**
     * Imports the way the studio does: preview first, then import with the
     * plan's digest. Answers with the preview when that already refuses.
     */
    const install = async (payload: Json) => {
      const { replace, publish, archiveDashboards, ...source } = payload;
      const shown = await post(routes.preview, '/api/v1/bundles/preview', source);
      if (shown.status !== 200) return shown;
      const { plan } = (await shown.json()) as { plan: { digest: string } };
      return post(routes.bundles, '/api/v1/bundles', {
        ...source,
        digest: plan.digest,
        ...(replace === undefined ? {} : { replace }),
        ...(publish === undefined ? {} : { publish }),
        ...(archiveDashboards === undefined ? {} : { archiveDashboards }),
      });
    };

    before(async () => {
      const databases = await createTestDatabases('cairn_b');
      const password = await import('../lib/auth/password');
      writableUrl = databases.writable;
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await password.hashPassword(PASSWORD);
      lib = {
        app: await import('../lib/db/app'),
        runner: await import('../lib/query/runner'),
        fetch: await import('../lib/bundles/fetch'),
      };
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        bundles: await import('../app/api/v1/bundles/route'),
        bundle: await import('../app/api/v1/bundles/[name]/route'),
        preview: await import('../app/api/v1/bundles/preview/route'),
        chart: await import('../app/api/v1/visualizations/preview/route'),
        exported: await import('../app/api/v1/dashboards/[slug]/bundle/route'),
        queries: await import('../app/api/v1/queries/route'),
        versions: await import('../app/api/v1/queries/[slug]/versions/route'),
        run: await import('../app/api/v1/queries/[slug]/run/route'),
      };
      cookie = cookieFrom(
        await routes.login.POST(
          request('POST', '/api/v1/auth/login', {
            body: { password: PASSWORD },
          }),
          undefined,
        ),
      );
      example = JSON.parse(
        await readFile(
          path.join(root, 'examples', 'bundles', 'gnosis-vpn.json'),
          'utf8',
        ),
      ) as Json;
    });

    after(async () => {
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    it('previews an import without changing anything', async () => {
      const response = await post(routes.preview, '/api/v1/bundles/preview', {
        bundle: example,
      });
      assert.equal(response.status, 200);
      const { plan } = await body<{ plan: Plan }>(response);
      assert.equal(plan.conflicts, 0);
      assert.ok(plan.items.every((item) => item.action === 'create'));
      const listed = await body<{ bundles: unknown[] }>(
        await routes.bundles.GET(
          request('GET', '/api/v1/bundles', { cookie }),
          undefined,
        ),
      );
      assert.deepEqual(listed.bundles, []);
    });

    it('imports a bundle, and importing it again changes nothing', async () => {
      const first = await install({
        bundle: example,
      });
      assert.equal(
        first.status,
        200,
        JSON.stringify(await first.clone().json()),
      );
      const { report } = await body<{ report: Report }>(first);
      const installed = await (
        await lib.app.appDb()
      ).query(
        `SELECT actor, target, detail FROM audit_log WHERE action = 'bundle.install' AND target = $1`,
        [example.name],
      );
      assert.equal(installed.rowCount, 1);
      assert.equal(installed.rows[0].detail.created, report.created.length);
      assert.ok(!JSON.stringify(installed.rows[0].detail).toLowerCase().includes('select'));
      // Everything the bundle holds: its lists, queries, charts and dashboards.
      const items = ['lists', 'queries', 'charts', 'dashboards'].reduce(
        (sum, key) => sum + (example[key] as unknown[]).length,
        0,
      );
      assert.equal(report.created.length, items);

      const again = await body<{ report: Report }>(
        await install({ bundle: example }),
      );
      assert.equal(again.report.created.length, 0);
      assert.equal(
        again.report.unchanged.filter((label) => label.startsWith('chart'))
          .length,
        (example.charts as unknown[]).length,
      );

      const { rows } = await (
        await lib.app.appDb()
      ).query<{ n: number }>(
        `SELECT count(*)::int AS n FROM visualizations
         WHERE bundle = 'gnosis-vpn' AND archived_at IS NULL`,
      );
      assert.equal(rows[0].n, (example.charts as unknown[]).length);
      const listed = await body<{
        bundles: Array<{ name: string; dashboards: Array<{ slug: string }> }>;
      }>(
        await routes.bundles.GET(
          request('GET', '/api/v1/bundles', { cookie }),
          undefined,
        ),
      );
      assert.deepEqual(
        listed.bundles.map((entry) => [
          entry.name,
          entry.dashboards.map((dashboard) => dashboard.slug).sort(),
        ]),
        [
          [
            'gnosis-vpn',
            (example.dashboards as Array<{ slug: string }>)
              .map((dashboard) => dashboard.slug)
              .sort(),
          ],
        ],
      );
    });

    it('plans the example bundle as all unchanged against itself', async () => {
      const { plan } = await body<{ plan: Plan }>(
        await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: example,
        }),
      );
      assert.deepEqual(
        plan.items.filter((item) => item.action !== 'unchanged'),
        [],
      );
      assert.ok(plan.items.length > 0);
    });

    it('keeps what it imports private until published', async () => {
      const db = await lib.app.appDb();
      const { rows } = await db.query<{ visibility: string; n: number }>(
        `SELECT visibility, count(*)::int AS n FROM (
           SELECT visibility FROM queries WHERE bundle = 'gnosis-vpn'
           UNION ALL SELECT visibility FROM dashboards WHERE bundle = 'gnosis-vpn'
         ) AS imported GROUP BY visibility`,
      );
      assert.deepEqual(
        rows.map((row) => row.visibility),
        ['private'],
      );

      // Published here, then imported again: the update keeps it public.
      await db.query(
        "UPDATE dashboards SET visibility = 'public' WHERE slug = 'gnosis-vpn'",
      );
      const again = await install({ bundle: example });
      assert.equal(again.status, 200);
      const kept = await db.query<{ visibility: string }>(
        "SELECT visibility FROM dashboards WHERE slug = 'gnosis-vpn'",
      );
      assert.equal(kept.rows[0].visibility, 'public');
    });

    it('installs only the bundle that was previewed', async () => {
      const unreviewed = await post(routes.bundles, '/api/v1/bundles', {
        bundle: example,
      });
      assert.equal(unreviewed.status, 400);

      const shown = await body<{ plan: Plan & { digest: string } }>(
        await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: example,
        }),
      );
      const changed = structuredClone(example) as Json;
      (changed.queries as Array<{ sql: string }>).at(-1)!.sql += '\n-- changed';
      const swapped = await post(routes.bundles, '/api/v1/bundles', {
        bundle: changed,
        digest: shown.plan.digest,
      });
      assert.equal(swapped.status, 409);
    });

    it('shows the SQL it would run, and which charts run their own', async () => {
      const { plan } = await body<{
        plan: {
          items: Array<{
            kind: string;
            action: string;
            sql?: { before: string | null; after: string };
            runsSql?: boolean;
            refreshSeconds?: number | null;
          }>;
        };
      }>(
        await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: example,
        }),
      );
      const queries = plan.items.filter(
        (item) => item.kind === 'query' || item.kind === 'fragment',
      );
      assert.ok(queries.length > 0);
      assert.ok(queries.every((item) => typeof item.sql?.after === 'string'));
      assert.ok(queries.every((item) => item.sql?.before === item.sql?.after));
      const sqlCharts = (
        example.charts as Array<{ config: { sql?: string } }>
      ).filter((chart) => chart.config.sql).length;
      assert.equal(
        plan.items.filter((item) => item.kind === 'chart' && item.runsSql).length,
        sqlCharts,
      );
    });

    it('asks before bringing back what was archived here', async () => {
      const db = await lib.app.appDb();
      const { rows } = await db.query<{ slug: string }>(
        "SELECT slug FROM queries WHERE bundle = 'gnosis-vpn' AND kind = 'query' LIMIT 1",
      );
      const slug = rows[0].slug;
      await db.query('UPDATE queries SET archived_at = now() WHERE slug = $1', [
        slug,
      ]);
      const { plan } = await body<{ plan: Plan }>(
        await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: example,
        }),
      );
      assert.ok(
        plan.items.some((item) => item.name === slug && item.action === 'restore'),
      );
      const refused = await install({ bundle: example });
      assert.equal(refused.status, 400);
      const archived = await db.query<{ archived: boolean }>(
        'SELECT archived_at IS NOT NULL AS archived FROM queries WHERE slug = $1',
        [slug],
      );
      assert.equal(archived.rows[0].archived, true);
      const restored = await install({ bundle: example, replace: true });
      assert.equal(restored.status, 200);
    });

    it('rebinds an existing chart when its bundle changes the query', async () => {
      const changed = structuredClone(example) as Json;
      const charts = changed.charts as Array<{ key: string; query: string; title: string }>;
      const queries = changed.queries as Array<{ slug: string; kind: string }>;
      const chart = charts[0];
      const previous = chart.query;
      chart.query = queries.find((query) => query.kind === 'query' && query.slug !== previous)!.slug;
      const response = await install({ bundle: changed });
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      const report = await body<{ report: Report }>(response);
      assert.ok(report.report.updated.includes(`chart ${chart.title}`));
      const db = await lib.app.appDb();
      const result = await db.query<{ slug: string }>(
        `SELECT q.slug FROM visualizations v JOIN queries q ON q.id = v.query_id
         WHERE v.seed_key = $1 AND v.archived_at IS NULL`,
        [chart.key.includes('/') ? chart.key : `gnosis-vpn/${chart.key}`],
      );
      assert.equal(result.rows[0]?.slug, chart.query);
      const restore = await install({ bundle: example });
      assert.equal(restore.status, 200);
    });

    it('carries the sources a query is limited to, and restores them', async () => {
      const limited = structuredClone(example) as Json;
      const queries = limited.queries as Array<{
        slug: string;
        kind: string;
        networks?: string[];
      }>;
      const target = queries.find((query) => query.kind === 'query')!;
      const original = target.networks ?? null;
      target.networks = ['jura'];
      const response = await install({ bundle: limited });
      assert.equal(
        response.status,
        200,
        JSON.stringify(await response.clone().json()),
      );
      const db = await lib.app.appDb();
      const stored = () =>
        db.query<{ networks: string[] | null }>(
          'SELECT networks FROM queries WHERE slug = $1',
          [target.slug],
        );
      assert.deepEqual((await stored()).rows[0].networks, ['jura']);

      // The example as it was puts the query back to what the bundle says.
      const restore = await install({ bundle: example });
      assert.equal(restore.status, 200);
      assert.deepEqual((await stored()).rows[0].networks, original);
    });

    it('runs every query of the example bundle on a Blokli-shaped source', async () => {
      const queries = (
        example.queries as Array<{ slug: string; kind: string }>
      ).filter((query) => query.kind === 'query');
      for (const query of queries) {
        const response = await routes.run.POST(
          request('POST', `/api/v1/queries/${query.slug}/run`, {
            cookie,
            body: { network: 'jura' },
          }),
          context({ slug: query.slug }),
        );
        const answer = await body<{
          runs?: Array<{ status: string; error?: string }>;
        }>(response);
        assert.equal(
          response.status,
          200,
          `${query.slug}: ${JSON.stringify(answer)}`,
        );
        assert.equal(
          answer.runs?.[0].status,
          'succeeded',
          `${query.slug}: ${JSON.stringify(answer)}`,
        );
      }
    });

    it('estimates relayed data from redemptions and their tickets’ winning probabilities', async () => {
      const app = await lib.app.appDb();
      const { rows: results } = await app.query<{ table_name: string }>(
        `SELECT r.table_name
           FROM query_results r
           JOIN query_versions v ON v.id = r.query_version_id
           JOIN queries q ON q.id = v.query_id
          WHERE q.slug = 'vpn-traffic' AND r.network = 'jura'`,
      );
      assert.equal(results.length, 1);
      const { rows } = await app.query<{
        gigabytes: number;
        expected: number;
        lowest_probability: number;
        highest_probability: number;
      }>(
        `SELECT SUM(gigabytes)::float8 AS gigabytes,
                SUM(CASE WHEN win_probability > 0 THEN (CASE direction WHEN 'downstream' THEN 1068 ELSE 170 END)::float8 / 1073741824 / win_probability ELSE 0 END)::float8 AS expected,
                MIN(win_probability)::float8 AS lowest_probability,
                MAX(win_probability)::float8 AS highest_probability
           FROM results.${results[0].table_name}`,
      );
      assert.ok(rows[0].gigabytes > 0);
      assert.ok(Math.abs(rows[0].gigabytes - rows[0].expected) < 1e-15);
      assert.ok(rows[0].lowest_probability > 0);
      assert.equal(
        rows[0].lowest_probability,
        rows[0].highest_probability,
      );
    });

    it('shows the winning probability of a client’s latest ticket', async () => {
      const app = await lib.app.appDb();
      const { rows: results } = await app.query<{ table_name: string }>(
        `SELECT r.table_name
           FROM query_results r
           JOIN query_versions v ON v.id = r.query_version_id
           JOIN queries q ON q.id = v.query_id
          WHERE q.slug = 'vpn-traffic' AND r.network = 'jura'`,
      );
      const { rows: latest } = await app.query<{ payer: string }>(
        `SELECT payer FROM results.${results[0].table_name}
          WHERE direction = 'upstream' ORDER BY time DESC LIMIT 1`,
      );
      const tile = (example.charts as Array<{ key: string; type: string; config: Json }>).find(
        (chart) => chart.key === 'gnosis-vpn-client/win-probability',
      );
      assert.ok(tile);
      const response = await post(routes.chart, '/api/v1/visualizations/preview', {
        query: 'vpn-traffic',
        type: tile.type,
        config: tile.config,
        network: 'jura',
        vars: { client: latest[0].payer },
      });
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      const drawn = await body<{ columns: Array<{ name: string }>; rows: unknown[][] }>(response);
      assert.deepEqual(drawn.columns.map((column) => column.name), ['time', 'win_probability', 'network']);
      assert.deepEqual(drawn.rows.map((entry) => entry.slice(1).map(Number)), [[1, 1]]);
    });

    it('saves every chart in the simple form or as SQL, never as bare steps', () => {
      const charts = example.charts as Array<{ key: string; type: VisualizationType; config: VisualizationConfig }>;
      for (const { key, type, config } of charts) {
        assert.notEqual(Boolean(config.builder), Boolean(config.sql), key);
        if (!config.builder) continue;
        // What the form compiles to is what the chart draws.
        const { steps, encoding } = finalizeConfig(type, { ...config, steps: [], encoding: {} });
        assert.deepEqual({ steps, encoding }, { steps: config.steps, encoding: config.encoding }, key);
      }
    });

    it('offers 1, 7 and 30 days on every dashboard, 7 by default', () => {
      const dashboards = example.dashboards as Array<{
        slug: string;
        variables: Array<{ type: string; options?: string[]; default?: string }>;
      }>;
      for (const { slug, variables } of dashboards) {
        const range = variables.find((entry) => entry.type === 'range');
        assert.deepEqual([range?.options, range?.default], [['1d', '7d', '30d'], '7d'], slug);
      }
    });

    it('keeps every chart that reads the range within two dates', async () => {
      const charts = example.charts as Array<{ key: string; query: string; type: string; config: Json }>;
      const app = await lib.app.appDb();
      const { rows: results } = await app.query<{ table_name: string }>(
        `SELECT r.table_name
           FROM query_results r
           JOIN query_versions v ON v.id = r.query_version_id
           JOIN queries q ON q.id = v.query_id
          WHERE q.slug = 'exit-roi-flows' AND r.network = 'jura'`,
      );
      const { rows: flows } = await app.query<{ node: string }>(
        `SELECT node FROM results.${results[0].table_name}
          WHERE amount > 0 AND node IS NOT NULL ORDER BY time LIMIT 1`,
      );
      const draw = async (key: string, range: string) => {
        const chart = charts.find((entry) => entry.key === key);
        assert.ok(chart, key);
        const response = await post(routes.chart, '/api/v1/visualizations/preview', {
          query: chart.query,
          type: chart.type,
          config: chart.config,
          network: 'jura',
          vars: { range, exit: flows[0]?.node ?? '0x00' },
        });
        assert.equal(response.status, 200, `${key}: ${JSON.stringify(await response.clone().json())}`);
        return (await body<{ rows: unknown[][] }>(response)).rows;
      };
      assert.ok(flows.length > 0);
      assert.ok((await draw('curvy-exits/income-expenses', 'all')).length > 0);
      // Nothing happened on these two days, so nothing may show.
      const before = '2015-01-01..2015-01-02';
      for (const key of ['income-expenses', 'safe-cumulative', 'safe-payouts'])
        assert.deepEqual(await draw(`curvy-exits/${key}`, before), [], key);
      for (const key of ['exit-share', 'roi', 'safe-received'])
        assert.deepEqual(await draw(`curvy-exits/${key}`, before), [[null]], key);
      for (const row of await draw('gnosis-vpn/exits-top-earners', before))
        assert.deepEqual(row.slice(2).map((value) => value && Number(value)), [0, 0, null], 'earners');
      // Hand-written range conditions are easy to get wrong for two dates.
      for (const { key, config } of charts)
        if (/\{\{range\}\}/.test(String(config.sql ?? '')))
          assert.match(String(config.sql), /\{\{range\.first_day\}\}/, key);
    });

    it('draws its charts over time by hour at 1 day, by day beyond', async () => {
      const charts = example.charts as Array<{ key: string; query: string; type: string; config: Json }>;
      const draw = async (key: string, range: string) => {
        const chart = charts.find((entry) => entry.key === key);
        assert.ok(chart, key);
        const response = await post(routes.chart, '/api/v1/visualizations/preview', {
          query: chart.query,
          type: chart.type,
          config: chart.config,
          network: 'jura',
          vars: { range, client: '0x00', relay: '0x00', exit: '0x00' },
        });
        assert.equal(response.status, 200, `${key}: ${JSON.stringify(await response.clone().json())}`);
        return body<{ columns: Array<{ name: string; type: string }>; rows: unknown[][] }>(response);
      };
      for (const key of [
        'gnosis-vpn/volume',
        'gnosis-vpn/daily-users',
        'gnosis-vpn/exits-withdrawn-per-day',
        'gnosis-vpn-client/daily',
        'gnosis-vpn-relay/daily',
      ]) {
        assert.deepEqual((await draw(key, '1d')).columns[0], { name: 'period', type: 'timestamptz' }, key);
        assert.deepEqual((await draw(key, '30d')).columns[0], { name: 'period', type: 'date' }, key);
      }
      for (const key of ['curvy-exits/income-expenses', 'curvy-pool/daily', 'curvy-pool/notes'])
        for (const range of ['1d', '30d'])
          assert.equal((await draw(key, range)).columns[0].name, 'period', key);

      // The newest day with traffic: its hours add up to its one daily bar.
      const weekly = (await draw('gnosis-vpn/volume', 'all')).rows;
      const week = String(weekly[weekly.length - 1][0]).slice(0, 10);
      const sunday = new Date(Date.parse(week) + 6 * 86_400_000).toISOString().slice(0, 10);
      const daily = (await draw('gnosis-vpn/volume', `${week}..${sunday}`)).rows;
      assert.ok(daily.length > 0);
      const day = String(daily[daily.length - 1][0]).slice(0, 10);
      const hourly = (await draw('gnosis-vpn/volume', `${day}..${day}`)).rows;
      assert.ok(hourly.length > 0);
      for (const [period] of hourly)
        assert.match(new Date(String(period)).toISOString(), new RegExp(`^${day}T\\d\\d:00:00\\.000Z$`));
      const total = (rows: unknown[][]) => rows.reduce((sum, row) => sum + Number(row[2]), 0);
      const expected = total(daily.filter((row) => String(row[0]).startsWith(day)));
      assert.ok(Math.abs(total(hourly) - expected) <= expected * 1e-9);
    });

    it('detects the exits from the service registry, with no list', async () => {
      // The fixture registers accounts 4 and 5 as gvpn:exit (5 updates its
      // metadata afterwards), a client that deregisters again, and account 7
      // with metadata that is not JSON. The list "exits" is empty.
      const app = await lib.app.appDb();
      const { rows } = await app.query<{ table_name: string }>(
        `SELECT r.table_name
           FROM query_results r
           JOIN query_versions v ON v.id = r.query_version_id
           JOIN queries q ON q.id = v.query_id
          WHERE q.slug = 'exit-nodes' AND r.network = 'jura'`,
      );
      assert.equal(rows.length, 1);
      const { rows: exits } = await app.query<{
        exit: string;
        name: string | null;
        found_in: string;
        vpn_server: string | null;
        wireguard_server: string | null;
        redemptions: string;
      }>(
        `SELECT exit, name, found_in, vpn_server, wireguard_server, redemptions
           FROM results.${rows[0].table_name} ORDER BY exit`,
      );
      const pad = (id: number) => `0x${id.toString(16).padStart(40, '0')}`;
      assert.deepEqual(
        exits.map((row) => [row.exit, row.name, row.found_in]),
        [
          [pad(4), 'GVPN-OLD-4', 'registry'],
          [pad(5), 'GVPN-KR-5', 'registry'],
          // A former exit stays listed, so the traffic it paid still counts.
          [pad(6), 'GVPN-GONE', 'registry'],
          [pad(7), null, 'registry'],
        ],
      );
      assert.equal(exits[1].vpn_server, '172.30.0.5:8000');
      assert.equal(exits[1].wireguard_server, '172.30.0.5:51820');
      assert.equal(exits[3].vpn_server, null);
      // The registered relays-paying exits make downstream traffic with no list.
      assert.ok(exits.slice(0, 2).every((row) => Number(row.redemptions) > 0));
    });

    it('names the exits from the service registry and keeps one that deregistered', async () => {
      const app = await lib.app.appDb();
      const pad = (id: number) => `0x${id.toString(16).padStart(40, '0')}`;
      const response = await routes.run.POST(
        request('POST', '/api/v1/queries/exit-nodes/run', { cookie, body: { network: 'jura' } }),
        context({ slug: 'exit-nodes' }),
      );
      const answer = await body<{ runs: Array<{ status: string; error?: string }> }>(response);
      assert.equal(answer.runs[0].status, 'succeeded', JSON.stringify(answer));
      const { rows: result } = await app.query<{ table_name: string }>(
        `SELECT r.table_name FROM query_results r
         JOIN query_versions v ON v.id = r.query_version_id
         JOIN queries q ON q.id = v.query_id
         WHERE q.slug = 'exit-nodes' AND r.network = 'jura'`,
      );
      const { rows } = await app.query<{ exit: string; name: string | null; found_in: string }>(
        `SELECT exit, name, found_in FROM results.${result[0].table_name} ORDER BY exit`,
      );
      assert.deepEqual(rows.map((row) => [row.exit, row.name, row.found_in]), [
        [pad(4), 'GVPN-OLD-4', 'registry'],
        [pad(5), 'GVPN-KR-5', 'registry'],
        [pad(6), 'GVPN-GONE', 'registry'],
        [pad(7), null, 'registry'],
      ]);
    });

    it('finds the payouts to a node’s Safe while the node was registered to it', async () => {
      // Safe 0x5f is shared by nodes a1, a2 and a3. a2 leaves it at block
      // 41000200. The Safe is paid at 41000150 (all three registered) and at
      // 41000250 (a2 gone). a4 has a Safe that was never paid.
      const addr = (id: number) => `'\\x${id.toString(16).padStart(40, '0')}'::bytea`;
      const word = (id: number) => `'\\x${id.toString(16).padStart(64, '0')}'::bytea`;
      const topic = (signature: string) => `event_topic('${signature}')`;
      const registry = (event: string, safe: number, node: number, block: number) =>
        `(${block}, 0, 0, ${addr(0x11a69a)}, ${topic(event)} || ${word(safe)} || ${word(node)}, '\\x'::bytea)`;
      const withdraw = (to: number, amount: bigint, block: number) =>
        `(${block}, 0, 1, ${addr(0x699791)}, ${topic('Withdraw(address,address,uint256)')} || ${word(0xd4fd)} || ${word(to)}, '\\x${amount.toString(16).padStart(64, '0')}'::bytea)`;
      const reg = 'RegisteredNodeSafe(address,address)';
      const dereg = 'DergisteredNodeSafe(address,address)';
      // The fixture's writer role cannot use the log sequence, so seed as admin.
      const seed = new URL(adminUrl as string);
      seed.pathname = new URL(writableUrl).pathname;
      const client = new Client({ connectionString: seed.toString() });
      await client.connect();
      try {
        await client.query(
          expandEventTopics(`INSERT INTO log (block_number, tx_index, log_index, address, topics, data) VALUES
            ${[
              registry(reg, 0x5f, 0xa1, 41000100),
              registry(reg, 0x5f, 0xa2, 41000100),
              registry(reg, 0x5f, 0xa3, 41000100),
              registry(reg, 0x60, 0xa4, 41000100),
              registry(dereg, 0x5f, 0xa2, 41000200),
              withdraw(0x5f, 1600000000000000000n, 41000150),
              withdraw(0x5f, 2000000000000000000n, 41000250),
            ].join(',\n')}`),
        );
      } finally {
        await client.end();
      }
      const app = await lib.app.appDb();
      const read = async (slug: string, columns: string, where = 'TRUE') => {
        const response = await routes.run.POST(
          request('POST', `/api/v1/queries/${slug}/run`, { cookie, body: { network: 'jura' } }),
          context({ slug }),
        );
        const answer = await body<{ runs: Array<{ status: string }> }>(response);
        assert.equal(answer.runs[0].status, 'succeeded', JSON.stringify(answer));
        const { rows } = await app.query<Record<string, string | number>>(
          `SELECT ${columns} FROM results.${(
            await app.query<{ table_name: string }>(
              `SELECT r.table_name FROM query_results r
                 JOIN query_versions v ON v.id = r.query_version_id
                 JOIN queries q ON q.id = v.query_id
                WHERE q.slug = $1 AND r.network = 'jura'`,
              [slug],
            )
          ).rows[0].table_name} WHERE ${where} ORDER BY 1, 2, 3`,
        );
        return rows;
      };
      const pad = (id: number) => `0x${id.toString(16).padStart(40, '0')}`;

      // A node sees its Safe's payouts made while it was registered: a2, removed
      // before the second one, has only the first. a4's Safe was never paid.
      const byNode = await read('curvy-node-safe-payouts', 'node, safe, amount::float8 AS amount, shared_by', 'node IS NOT NULL');
      assert.deepEqual(
        byNode.map((row) => [row.node, row.safe, row.amount, row.shared_by]),
        [
          [pad(0xa1), pad(0x5f), 1.6, 2],
          [pad(0xa1), pad(0x5f), 2, 2],
          [pad(0xa2), pad(0x5f), 1.6, 2],
          [pad(0xa3), pad(0x5f), 1.6, 2],
          [pad(0xa3), pad(0x5f), 2, 2],
        ],
      );
      assert.ok(byNode.every((row) => row.node !== pad(0xa4)));

      // A Safe lists each payout once, with the nodes registered now: two.
      const bySafe = await read('curvy-node-safe-payouts', 'safe, amount::float8 AS amount, shared_by', 'node IS NULL');
      assert.deepEqual(
        bySafe.map((row) => [row.safe, row.shared_by]),
        [[pad(0x5f), 2], [pad(0x5f), 2]],
      );
      const nodes = await read('safe-nodes', 'safe, node, shared_by');
      assert.deepEqual(
        nodes.map((row) => [row.safe, row.node, row.shared_by]),
        [
          [pad(0x5f), pad(0xa1), 2],
          [pad(0x5f), pad(0xa3), 2],
          [pad(0x60), pad(0xa4), 1],
        ],
      );
    });

    it('reads the Curvy pool: deposits by path, note batches without padding, and settings', async () => {
      // A router deposit (Deposit and RouterShield in transaction 0xa1) of a
      // token other than wxHOPR, a direct deposit of wxHOPR (0xa2), a batch of
      // created notes padded with a zero slot, a commitment and a nullifier
      // batch, a fee change and a token.
      const hex = (n: bigint | number) => n.toString(16).padStart(64, '0');
      const addr = (id: number) => `'\\x${id.toString(16).padStart(40, '0')}'::bytea`;
      const word = (id: number) => `'\\x${hex(id)}'::bytea`;
      const words = (...values: Array<bigint | number>) => `'\\x${values.map(hex).join('')}'::bytea`;
      const topic = (signature: string) => `event_topic('${signature}')`;
      const tx = (id: number) => `'\\x${hex(id)}'::bytea`;
      const wxhopr = `'\\x${'0'.repeat(24)}d4fdec44db9d44b8f2b6d529620f9c0c7066a2c1'::bytea`;
      const ether = 10n ** 18n;
      // PendingNotes(noteIds, ephemeralKeys, viewTags, tokens, amounts,
      // isPlaintext): six offsets, then each array as a length and its items.
      const arrays: bigint[][] = [
        [2n, 5n, 0n], // noteIds: one note and a padding slot
        [64n, 160n, 2n, 1n, 2n, 2n, 3n, 4n], // ephemeralKeys: two arrays
        [2n, 7n, 0n], // viewTags
        [2n, 1n, 0n], // tokens
        [2n, 10n * ether, 0n], // amounts
        [2n, 1n, 0n], // isPlaintext
      ];
      const offsets: bigint[] = [];
      let at = 6n * 32n;
      for (const array of arrays) {
        offsets.push(at);
        at += BigInt(array.length) * 32n;
      }
      const pending = words(...offsets, ...arrays.flat());
      const transferred = words(...offsets, ...arrays.slice(0, -1).flat(), 2, 0, 0);
      const row = (block: number, logIndex: number, hash: string, address: string, topics: string, data: string) =>
        `(${block}, 0, ${logIndex}, ${hash}, ${address}, ${topics}, ${data})`;
      const app = await lib.app.appDb();
      const read = async (slug: string, columns: string, where = 'TRUE') => {
        const response = await routes.run.POST(
          request('POST', `/api/v1/queries/${slug}/run`, { cookie, body: { network: 'jura' } }),
          context({ slug }),
        );
        const answer = await body<{ runs: Array<{ status: string }> }>(response);
        assert.equal(answer.runs[0].status, 'succeeded', JSON.stringify(answer));
        const table = (
          await app.query<{ table_name: string }>(
            `SELECT r.table_name FROM query_results r
               JOIN query_versions v ON v.id = r.query_version_id
               JOIN queries q ON q.id = v.query_id
              WHERE q.slug = $1 AND r.network = 'jura'`,
            [slug],
          )
        ).rows[0].table_name;
        const { rows } = await app.query<Record<string, string | number | null>>(
          `SELECT ${columns} FROM results.${table} WHERE ${where} ORDER BY 1, 2`,
        );
        return rows;
      };
      // The router deposit's sender (0xdd) is the Safe of one VPN client; a
      // second one (0xee, in transaction 0xa8) is a Safe two clients share.
      const [vpnClient, sharing, sharingToo] = (await read('client-deployments', 'client, time')).map((entry) => String(entry.client));
      const clientWord = (address: string) => `'\\x${'0'.repeat(24)}${address.slice(2)}'::bytea`;
      const registered = (block: number, safe: number, node: string) =>
        row(block, 1, tx(block), addr(0x195a), `${topic('RegisteredNodeSafe(address,address)')} || ${word(safe)} || ${clientWord(node)}`, `'\\x'::bytea`);
      const seed = new URL(adminUrl as string);
      seed.pathname = new URL(writableUrl).pathname;
      const client = new Client({ connectionString: seed.toString() });
      await client.connect();
      try {
        await client.query(
          expandEventTopics(`INSERT INTO log (block_number, tx_index, log_index, transaction_hash, address, topics, data) VALUES
            ${[
              row(42000100, 1, tx(0xa1), addr(0x699791), `${topic('Deposit(address,address,uint256)')} || ${word(0xd4fd)} || ${word(0x3f2b)}`, words(10n * ether)),
              row(42000100, 2, tx(0xa1), addr(0x863a65), `${topic('RouterShield(address,address,uint256,uint256)')} || ${word(0xdd)} || ${word(0x3f2b)} || ${word(1)}`, words(10n * ether)),
              row(42000110, 1, tx(0xa2), addr(0x699791), `${topic('Deposit(address,address,uint256)')} || ${wxhopr} || ${word(0x3f2b)}`, words(3n * ether)),
              row(42000100, 3, tx(0xa1), addr(0x3f2b), topic('PendingNotes(uint256[],uint256[][2],uint16[],uint256[],uint256[],bool[])'), pending),
              row(42000120, 1, tx(0xa3), addr(0x3f2b), `${topic('CommittedNotes(uint256,uint256[])')} || ${word(1)}`, words(32, 3, 5, 9, 0)),
              row(42000130, 1, tx(0xa4), addr(0x3f2b), `${topic('CommittedNullifiers(uint256,uint256[])')} || ${word(1)}`, words(32, 2, 11, 0)),
              row(42000090, 1, tx(0xa5), addr(0x699791), topic('TokenRegistration(address,uint256)'), `${wxhopr} || ${word(1)}`),
              row(42000091, 1, tx(0xa6), addr(0x699791), topic('FeeChange((uint96,uint96))'), words(5, 10)),
              // A transfer creates private notes and spends one; 0xa1 is a deposit
              // and 0xa4, which only spends, a withdrawal.
              row(42000135, 1, tx(0xa9), addr(0x3f2b), topic('PendingNotes(uint256[],uint256[][2],uint16[],uint256[],uint256[],bool[])'), transferred),
              row(42000135, 2, tx(0xa9), addr(0x3f2b), `${topic('CommittedNullifiers(uint256,uint256[])')} || ${word(2)}`, words(32, 2, 12, 0)),
              registered(42000080, 0xdd, vpnClient),
              registered(42000081, 0xee, sharing),
              registered(42000082, 0xee, sharingToo),
              row(42000140, 1, tx(0xa8), addr(0x699791), `${topic('Deposit(address,address,uint256)')} || ${wxhopr} || ${word(0x3f2b)}`, words(4n * ether)),
              row(42000140, 2, tx(0xa8), addr(0x863a65), `${topic('RouterShield(address,address,uint256,uint256)')} || ${word(0xee)} || ${word(0x3f2b)} || ${word(1)}`, words(4n * ether)),
            ].join(',\n')}`),
        );
        // Those three transactions happened on one day.
        await client.query(
          `INSERT INTO block (number, hash, timestamp)
           SELECT n, decode(repeat('00', 32), 'hex'), TIMESTAMPTZ '2026-01-01 12:00Z'
           FROM unnest(ARRAY[42000100, 42000130, 42000135]) AS n
           ON CONFLICT (number) DO UPDATE SET timestamp = EXCLUDED.timestamp`,
        );
      } finally {
        await client.end();
      }

      // The router deposit names its sender; the direct one cannot.
      // A Safe with one client leads to it; a shared one to none, since the
      // chain does not say which of its clients paid, and says how many share it.
      const deposits = await read('curvy-pool-flows', 'path, label, token, amount::float8 AS amount, signed::float8 AS signed, node', `kind = 'deposit'`);
      assert.deepEqual(
        deposits.map((entry) => [entry.path, entry.label, entry.token, entry.amount, entry.signed, entry.node]),
        [
          ['direct', 'direct deposit', 'wxHOPR', 3, 3, null],
          ['router', '0x0000…00dd', '0x000000000000000000000000000000000000d4fd', 10, 10, vpnClient],
          ['router', '0x0000…00ee (2 clients)', 'wxHOPR', 4, 4, null],
        ],
      );
      // On the client dashboards the shared Safe's deposit counts for each of
      // its clients, saying how many there are.
      const paid = await read('curvy-client-deposits', 'client, account, amount::float8 AS amount, shared_by');
      assert.deepEqual(
        paid.map((entry) => [entry.client, entry.account, entry.amount, entry.shared_by]),
        [
          [vpnClient, `0x${'0'.repeat(38)}dd`, 10, 1],
          [sharing, `0x${'0'.repeat(38)}ee`, 4, 2],
          [sharingToo, `0x${'0'.repeat(38)}ee`, 4, 2],
        ].sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1]))),
      );
      // A withdrawal counts against what the pool holds.
      const withdrawals = await read('curvy-pool-flows', 'kind, amount::float8 AS amount, signed::float8 AS signed', `kind = 'withdrawal'`);
      assert.ok(withdrawals.length > 0);
      assert.ok(withdrawals.every((entry) => Number(entry.signed) === -Number(entry.amount)));

      // Padding slots are not notes; the plaintext flag follows its note.
      const notes = await read('curvy-pool-notes', 'kind, plaintext::int AS plaintext, notes::int AS notes');
      assert.deepEqual(
        notes.map((entry) => [entry.kind, entry.notes, entry.plaintext]),
        [
          ['committed', 2, null],
          ['created', 1, 0],
          ['created', 1, 1],
          ['spent', 1, null],
          ['spent', 1, null],
        ],
      );

      // The pool's tile counts transactions, telling them apart by those notes.
      const tile = (example.charts as Array<{ key: string; type: string; config: Json }>).find(
        (chart) => chart.key === 'curvy-pool/notes',
      );
      assert.ok(tile);
      const drawn = await body<{ columns: Array<{ name: string }>; rows: unknown[][] }>(
        await post(routes.chart, '/api/v1/visualizations/preview', {
          query: 'curvy-pool-notes',
          type: tile.type,
          config: tile.config,
          network: 'jura',
          vars: { range: 'all' },
        }),
      );
      assert.deepEqual(drawn.columns.map((column) => column.name), ['period', 'deposits', 'transfers', 'withdrawals']);
      assert.deepEqual(drawn.rows.map((entry) => entry.slice(1).map(Number)), [[1, 1, 1]]);

      // What the pool holds is totalled over every flow, then cut to the window.
      const flows = (example.charts as Array<{ key: string; type: string; config: Json }>).find(
        (chart) => chart.key === 'curvy-pool/daily',
      );
      assert.ok(flows);
      const over = async (range: string) => {
        const response = await post(routes.chart, '/api/v1/visualizations/preview', {
          query: 'curvy-pool-flows',
          type: flows.type,
          config: flows.config,
          network: 'jura',
          vars: { range },
        });
        assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
        const result = await body<{ columns: Array<{ name: string }>; rows: unknown[][] }>(response);
        assert.deepEqual(
          result.columns.map((column) => column.name),
          ['period', 'deposited', 'withdrawn', 'held'],
        );
        return result.rows;
      };
      const all = await over('all');
      const total = Number(all[all.length - 1][3]);
      assert.notEqual(total, 0);
      const sum = (rows: unknown[][]) =>
        rows.reduce((acc, row) => acc + Number(row[1] ?? 0) + Number(row[2] ?? 0), 0);
      assert.ok(Math.abs(sum(all) - total) < 1e-9);
      // No flow in the last day: every hour shows what the pool holds, not zero.
      const quiet = await over('1d');
      assert.ok(quiet.length >= 24);
      assert.deepEqual([...new Set(quiet.map((row) => Number(row[3])))], [total]);
      assert.equal(sum(quiet), 0);
      // Before the first flow there is nothing to draw.
      assert.deepEqual(await over('2015-01-01..2015-01-02'), []);

      const changes = await read('curvy-pool-changes', 'change, detail');
      assert.deepEqual(
        changes.map((entry) => [entry.change, entry.detail]),
        [
          ['fees', 'deposit 5, withdrawal 10'],
          ['token registered', '0xd4fdec44db9d44b8f2b6d529620f9c0c7066a2c1 as token 1'],
        ],
      );
    });

    it('exports a dashboard with what it links to, fragments first', async () => {
      const response = await routes.exported.GET(
        request('GET', '/api/v1/dashboards/gnosis-vpn/bundle', { cookie }),
        context({ slug: 'gnosis-vpn' }),
      );
      assert.equal(response.status, 200);
      assert.match(
        response.headers.get('content-disposition') ?? '',
        /gnosis-vpn\.cairn\.json/,
      );
      const exported = await body<{
        queries: Array<{ slug: string; kind: string; sql: string }>;
        charts: unknown[];
        dashboards: Array<{ slug: string; widgets: Array<{ kind: string; text?: string; width: number; options: { textStyle?: string } }> }>;
      }>(response);
      assert.deepEqual(
        exported.dashboards.map((dashboard) => dashboard.slug),
        ['gnosis-vpn', 'curvy-exits', 'gnosis-vpn-client', 'gnosis-vpn-relay', 'curvy-pool'],
      );
      assert.equal(exported.charts.length, (example.charts as unknown[]).length);
      // Headings and notes survive the export, dashboard by dashboard.
      const textWidgets = (dashboards: Array<{ widgets: Array<{ kind: string }> }>) =>
        dashboards.map(
          (dashboard) =>
            dashboard.widgets.filter((widget) => widget.kind === 'text').length,
        );
      const original = example.dashboards as Array<{
        slug: string;
        widgets: Array<{ kind: string }>;
      }>;
      assert.deepEqual(
        textWidgets(exported.dashboards),
        exported.dashboards.map((dashboard) =>
          textWidgets(original.filter((entry) => entry.slug === dashboard.slug))[0],
        ),
      );
      // Each query comes after every fragment it names.
      const seen = new Set<string>();
      for (const query of exported.queries) {
        for (const name of fragmentsNamed(query.sql)) {
          if (exported.queries.some((entry) => entry.slug === name))
            assert.ok(seen.has(name), `${name} before ${query.slug}`);
        }
        seen.add(query.slug);
      }
      // Imported back, it is the same bundle: nothing would change.
      const { plan } = await body<{ plan: Plan }>(
        await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: exported,
        }),
      );
      assert.equal(plan.conflicts, 0);
      assert.ok(plan.items.every((item) => item.action === 'unchanged'));

      const reader = await routes.exported.GET(
        request('GET', '/api/v1/dashboards/gnosis-vpn/bundle'),
        context({ slug: 'gnosis-vpn' }),
      );
      assert.equal(reader.status, 401);
    });

    it('exports all of a bundle, and archives a missing dashboard only when asked', async () => {
      const dashboard = (slug: string, chart: string, to?: string) => ({
        slug,
        title: `The ${slug}`,
        description: `About ${slug}`,
        visibility: 'private',
        variables: [{ name: 'item', type: 'text', label: 'Item', default: '' }],
        widgets: [
          {
            chart,
            width: 12,
            height: 200,
            options: to
              ? { link: { column: 'one', var: 'item', dashboard: to } }
              : {},
          },
        ],
      });
      const query = (slug: string) => ({
        slug,
        title: slug,
        kind: 'query',
        sql: 'SELECT 1 AS one',
      });
      const chart = (key: string, of: string) => ({
        key,
        query: of,
        title: key,
        type: 'table',
        config: { steps: [], encoding: {}, options: {} },
      });
      const pack = {
        format: 'cairn-bundle',
        version: 1,
        name: 'pack',
        title: 'Pack',
        description: 'Two dashboards',
        lists: [],
        queries: [query('pack-all'), query('pack-one')],
        charts: [chart('all', 'pack-all'), chart('one', 'pack-one')],
        dashboards: [
          dashboard('pack-front', 'all', 'pack-item'),
          dashboard('pack-item', 'one'),
        ],
      };
      const first = await install({ bundle: pack });
      assert.equal(first.status, 200, JSON.stringify(await first.clone().json()));
      const exportOf = async (slug: string) => {
        const response = await routes.exported.GET(
          request('GET', `/api/v1/dashboards/${slug}/bundle`, { cookie }),
          context({ slug }),
        );
        const file = /filename="(.*)"/.exec(
          response.headers.get('content-disposition') ?? '',
        )?.[1];
        const { name, title, description, dashboards } = await body<{
          name: string;
          title: string;
          description: string;
          dashboards: Array<{ slug: string }>;
        }>(response);
        return {
          name,
          title,
          description,
          file,
          dashboards: dashboards.map((entry) => entry.slug),
        };
      };
      const heading = {
        name: 'pack',
        title: 'Pack',
        description: 'Two dashboards',
        file: 'pack.cairn.json',
      };
      assert.deepEqual(await exportOf('pack-front'), {
        ...heading,
        dashboards: ['pack-front', 'pack-item'],
      });
      // Nothing on it links to the other one, which comes along all the same.
      assert.deepEqual(await exportOf('pack-item'), {
        ...heading,
        dashboards: ['pack-item', 'pack-front'],
      });
      const db = await lib.app.appDb();
      // Installed before headings were recorded: the name is known all the same.
      await db.query(
        `UPDATE bundle_sources SET title = NULL, description = NULL WHERE name = 'pack'`,
      );
      assert.deepEqual(await exportOf('pack-item'), {
        ...heading,
        title: 'The pack-item',
        description: 'About pack-item',
        dashboards: ['pack-item', 'pack-front'],
      });

      // A file without the front: it stays, with its chart and its query.
      const part = {
        ...pack,
        queries: [query('pack-one')],
        charts: [chart('one', 'pack-one')],
        dashboards: [dashboard('pack-item', 'one')],
      };
      const { plan } = await body<{ plan: Plan }>(
        await post(routes.preview, '/api/v1/bundles/preview', { bundle: part }),
      );
      const acts = (items: Plan['items']) =>
        items
          .filter((item) => item.action !== 'unchanged')
          .map((item) => `${item.action} ${item.kind}`)
          .sort();
      assert.deepEqual(acts(plan.items), [
        'keep chart',
        'keep dashboard',
        'keep query',
      ]);
      assert.equal(plan.otherDashboards?.count, 1);
      assert.deepEqual(acts(plan.otherDashboards!.items), [
        'archive chart',
        'archive dashboard',
        'archive query',
      ]);
      const live = async () =>
        (
          await db.query<{ name: string }>(
            `SELECT slug AS name FROM dashboards WHERE bundle = 'pack' AND archived_at IS NULL
             UNION ALL
             SELECT slug FROM queries WHERE bundle = 'pack' AND archived_at IS NULL
             ORDER BY 1`,
          )
        ).rows.map((row) => row.name);
      const kept = await body<{ report: { archived: string[] } }>(
        await install({ bundle: part }),
      );
      assert.deepEqual(kept.report.archived, []);
      assert.deepEqual(await live(), [
        'pack-all',
        'pack-front',
        'pack-item',
        'pack-one',
      ]);
      const asked = await body<{ report: { archived: string[] } }>(
        await install({ bundle: part, archiveDashboards: true }),
      );
      assert.equal(asked.report.archived.length, 3);
      assert.deepEqual(await live(), ['pack-item', 'pack-one']);
      const removed = await routes.bundle.DELETE(
        request('DELETE', '/api/v1/bundles/pack', { cookie }),
        context({ name: 'pack' }),
      );
      assert.equal(removed.status, 200);
    });

    it('leaves out a built-in fragment whose own copy was archived', async () => {
      const db = await lib.app.appDb();
      const { createQuery } = await import('../lib/query/store');
      const slugs = async () =>
        (
          await body<{ queries: Array<{ slug: string }> }>(
            await routes.exported.GET(
              request('GET', '/api/v1/dashboards/gnosis-vpn/bundle', { cookie }),
              context({ slug: 'gnosis-vpn' }),
            ),
          )
        ).queries.map((query) => query.slug);
      assert.ok(!(await slugs()).includes('hex'));
      const { rows: [user] } = await db.query<{ id: string; username: string }>(
        'SELECT id, username FROM users LIMIT 1',
      );
      await createQuery(
        { slug: 'hex', title: 'Hex', kind: 'fragment', sql: "'0x' || encode({{$value = '\\x00'::bytea}}, 'hex')" },
        { userId: user.id, username: user.username, email: null, role: 'admin' },
      );
      // One in use here is what the queries read, so it travels with them.
      assert.ok((await slugs()).includes('hex'));
      await db.query(`UPDATE queries SET archived_at = now() WHERE slug = 'hex'`);
      assert.ok(!(await slugs()).includes('hex'));
      await db.query(`DELETE FROM queries WHERE slug = 'hex'`);
    });

    it('will not overwrite what came from elsewhere unless told to', async () => {
      await post(routes.queries, '/api/v1/queries', {
        slug: 'mine',
        title: 'Mine',
        sql: 'SELECT 1 AS one',
      });
      const other = {
        format: 'cairn-bundle',
        version: 1,
        name: 'other',
        title: 'Other',
        queries: [
          {
            slug: 'mine',
            title: 'Theirs',
            kind: 'query',
            sql: 'SELECT 2 AS two',
          },
        ],
        charts: [
          { key: 'n', query: 'mine', title: 'N', type: 'table', config: {} },
        ],
        dashboards: [
          {
            slug: 'other',
            title: 'Other',
            widgets: [
              { kind: 'visualization', chart: 'n', width: 6, height: 200 },
            ],
          },
        ],
      };
      const { plan } = await body<{ plan: Plan }>(
        await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: other,
        }),
      );
      assert.equal(plan.conflicts, 1);
      const refused = await install({
        bundle: other,
      });
      assert.equal(refused.status, 400);
      const replaced = await install({
        bundle: other,
        replace: true,
      });
      assert.equal(replaced.status, 200);
    });

    it('rejects a file that is not a bundle, saying where', async () => {
      const response = await post(routes.preview, '/api/v1/bundles/preview', {
        bundle: {
          ...example,
          charts: [{ key: 'x', query: 'nope', title: 'X', type: 'table' }],
        },
      });
      assert.equal(response.status, 400);
      assert.match(
        (await body<{ error: string }>(response)).error,
        /charts\[0\]/,
      );
    });

    it('downloads bundles over https from public addresses only', async () => {
      for (const url of [
        'http://example.com/b.json',
        'https://127.0.0.1/b.json',
        'https://localhost/b.json',
        'https://[::1]/b.json',
        'https://169.254.169.254/latest',
        // The forms a hand-written blocklist used to miss.
        'https://[::ffff:7f00:1]/b.json',
        'https://[::ffff:127.0.0.1]/b.json',
        'https://[64:ff9b::a9fe:a9fe]/b.json',
        'https://[2002:7f00:1::]/b.json',
        'https://[::7f00:1]/b.json',
        'https://[::1:0:0:1]/b.json',
        'https://[::ffff:0:7f00:1]/b.json',
        'https://[::a00:1]/b.json',
        'https://[fec0::1]/b.json',
        'https://198.18.0.1/b.json',
        'https://192.0.0.8/b.json',
        'https://2130706433/b.json',
      ]) {
        await assert.rejects(
          lib.fetch.fetchBundle(url),
          /https only|private/,
          url,
        );
      }
      for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])
        assert.equal(lib.fetch.publicAddress(address), true, address);
      for (const address of [
        '10.1.2.3',
        'fd00::1',
        '::ffff:10.0.0.1',
        '100.64.0.1',
        '::7f00:1',
        '::808:808',
        '::1:0:0:1',
        '::ffff:0:7f00:1',
        'fec0::1',
        'feff::1',
      ])
        assert.equal(lib.fetch.publicAddress(address), false, address);
    });

    /** Makes the audit log refuse an action, to fail a change after its work. */
    const refuseAudit = async (action: string, run: () => Promise<void>) => {
      const db = await lib.app.appDb();
      await db.query(`CREATE FUNCTION refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.action = '${action}' THEN RAISE EXCEPTION 'audit refused'; END IF;
          RETURN NEW;
        END $$`);
      await db.query(
        'CREATE TRIGGER refuse_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION refuse_audit()',
      );
      try {
        await run();
      } finally {
        await db.query('DROP TRIGGER refuse_audit ON audit_log');
        await db.query('DROP FUNCTION refuse_audit()');
      }
    };

    it('archives what a newer file of a bundle dropped', async () => {
      const newer = structuredClone(example) as {
        queries: Array<{ slug: string }>;
        charts: Array<{ key: string }>;
        dashboards: Array<{ widgets: Array<{ chart?: string }> }>;
      };
      newer.queries = newer.queries.filter(
        (query) => query.slug !== 'recent-redemptions',
      );
      newer.charts = newer.charts.filter(
        (chart) => chart.key !== 'gnosis-vpn/feed',
      );
      for (const dashboard of newer.dashboards)
        dashboard.widgets = dashboard.widgets.filter(
          (widget) => widget.chart !== 'gnosis-vpn/feed',
        );
      const { plan } = await body<{ plan: Plan }>(
        await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: newer,
        }),
      );
      assert.deepEqual(
        plan.items
          .filter((item) => item.action === 'archive')
          .map((item) => `${item.kind} ${item.name}`)
          .sort(),
        ['chart gnosis-vpn/feed', 'query recent-redemptions'],
      );
      const archivedCount = async () =>
        Number(
          (
            await (
              await lib.app.appDb()
            ).query(
              `SELECT count(*) AS n FROM queries WHERE slug = 'recent-redemptions' AND archived_at IS NOT NULL`,
            )
          ).rows[0].n,
        );
      // A failure after the archiving, inside its transaction, undoes it.
      await refuseAudit('bundle.install', async () => {
        const failed = await install({ bundle: newer });
        assert.equal(failed.status, 500);
        assert.equal(await archivedCount(), 0);
      });
      const imported = await body<{ report: { archived: string[] } }>(
        await install({ bundle: newer }),
      );
      assert.equal(imported.report.archived.length, 2);
      assert.equal(await archivedCount(), 1);
      const { rows } = await (
        await lib.app.appDb()
      ).query<{ archived: boolean }>(
        `SELECT archived_at IS NOT NULL AS archived FROM queries WHERE slug = 'recent-redemptions'`,
      );
      assert.equal(rows[0].archived, true);
    });

    it('removes a bundle, keeping what something else still uses', async () => {
      // A query of one's own that inlines one of the bundle's fragments.
      const mine = await post(routes.queries, '/api/v1/queries', {
        slug: 'counts-keys',
        title: 'Counts keys',
        sql: 'SELECT COUNT(*) AS n FROM {{> key-bindings}} AS k',
      });
      assert.equal(mine.status, 201);
      const where = context({ name: 'gnosis-vpn' });
      const { plan } = await body<{ plan: Retirement }>(
        await routes.bundle.GET(
          request('GET', '/api/v1/bundles/gnosis-vpn', { cookie }),
          where,
        ),
      );
      assert.deepEqual(
        plan.keep.map((item) => [item.name, item.reason]),
        [['key-bindings', 'read by the query counts-keys']],
      );
      assert.ok(
        plan.archive.some(
          (item) => item.kind === 'dashboard' && item.name === 'gnosis-vpn',
        ),
      );
      const remove = () =>
        routes.bundle.DELETE(
          request('DELETE', '/api/v1/bundles/gnosis-vpn', { cookie }),
          where,
        );
      // A failure after the archiving, inside its transaction, undoes it.
      await refuseAudit('bundle.remove', async () => {
        assert.equal((await remove()).status, 500);
        const still = await (
          await lib.app.appDb()
        ).query(
          `SELECT 1 FROM dashboards WHERE bundle = 'gnosis-vpn' AND archived_at IS NULL`,
        );
        assert.ok(still.rowCount);
      });
      const removed = await remove();
      assert.equal(removed.status, 200);
      const logged = await (
        await lib.app.appDb()
      ).query(
        `SELECT detail FROM audit_log WHERE action = 'bundle.remove' AND target = 'gnosis-vpn'`,
      );
      assert.equal(logged.rowCount, 1);
      assert.equal(logged.rows[0].detail.kept, 1);
      const listed = await body<{
        bundles: Array<{
          name: string;
          dashboards: unknown[];
          queries: number;
          charts: number;
        }>;
      }>(
        await routes.bundles.GET(
          request('GET', '/api/v1/bundles', { cookie }),
          undefined,
        ),
      );
      const left = listed.bundles.find((entry) => entry.name === 'gnosis-vpn');
      assert.deepEqual(
        left && [left.dashboards.length, left.charts, left.queries],
        [0, 0, 1],
      );
      const unauthorised = await routes.bundle.DELETE(
        request('DELETE', '/api/v1/bundles/other'),
        context({ name: 'other' }),
      );
      assert.equal(unauthorised.status, 401);
    });

    describe('ownership', () => {
      const small = (name: string, key: string, extra: Json = {}) => ({
        format: 'cairn-bundle',
        version: 1,
        name,
        title: name,
        queries: [
          { slug: `${name}-q`, title: 'Q', kind: 'query', sql: 'SELECT 1 AS one' },
        ],
        charts: [
          { key, query: `${name}-q`, title: 'C', type: 'table', config: {} },
        ],
        dashboards: [
          {
            slug: `${name}-d`,
            title: 'D',
            widgets: [{ kind: 'visualization', chart: key, width: 6, height: 200 }],
          },
        ],
        ...extra,
      });
      const preview = async (payload: Json) =>
        (await body<{ plan: Plan & { sourceChanged?: Json } }>(
          await post(routes.preview, '/api/v1/bundles/preview', payload),
        )).plan;

      it('treats another bundle\'s chart key as a conflict, not an update', async () => {
        assert.equal((await install({ bundle: small('owner', 'own') })).status, 200);
        const evil = small('evil', 'owner/own');
        const shown = await preview({ bundle: evil });
        assert.equal(shown.conflicts, 1);
        assert.equal(
          shown.items.find((item) => item.kind === 'chart')?.action,
          'replace',
        );
        const refused = await install({ bundle: evil });
        assert.equal(refused.status, 400);
        const { rows } = await (
          await lib.app.appDb()
        ).query<{ title: string; bundle: string }>(
          `SELECT title, bundle FROM visualizations WHERE seed_key = 'owner/own'`,
        );
        assert.deepEqual(rows[0], { title: 'C', bundle: 'owner' });
      });

      it('flags a same-named bundle that comes from another source', async () => {
        const named = small('moved', 'k');
        assert.equal((await install({ bundle: named })).status, 200);
        assert.equal((await preview({ bundle: named })).sourceChanged, undefined);
        const { rows } = await (
          await lib.app.appDb()
        ).query<{ source: string }>(
          `SELECT source FROM bundle_sources WHERE name = 'moved'`,
        );
        assert.equal(rows[0].source, 'inline');
        await (
          await lib.app.appDb()
        ).query(`UPDATE bundle_sources SET source = 'https://a.example/x' WHERE name = 'moved'`);
        const flagged = await preview({ bundle: named });
        assert.deepEqual(flagged.sourceChanged, {
          before: 'https://a.example/x',
          after: 'inline',
        });
        assert.equal(flagged.conflicts, 1);
        assert.equal((await install({ bundle: named })).status, 400);
        assert.equal((await install({ bundle: named, replace: true })).status, 200);
      });

      it('refuses a widget size at preview that the import would refuse', async () => {
        const tall = small('tall', 'k');
        tall.dashboards[0].widgets[0].height = 5_000;
        const response = await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: tall,
        });
        assert.equal(response.status, 400);
        assert.match((await body<{ error: string }>(response)).error, /height/);
      });

      it('leaves nothing behind when an install fails late', async () => {
        const broken = small('broken', 'k', {
          queries: [
            { slug: 'broken-q', title: 'Q', kind: 'query', sql: 'SELECT 1 AS one' },
            { slug: 'broken-f', title: 'F', kind: 'fragment', sql: 'SELECT 1' },
          ],
          charts: [
            { key: 'k', query: 'broken-q', title: 'C', type: 'table', config: {} },
            // A fragment has no result to chart: refused once the rest is written.
            { key: 'f', query: 'broken-f', title: 'F', type: 'table', config: {} },
          ],
        });
        const refused = await install({ bundle: broken });
        assert.equal(refused.status, 400);
        const db = await lib.app.appDb();
        const left = await db.query(
          `SELECT
             (SELECT count(*) FROM queries WHERE slug LIKE 'broken-%') AS queries,
             (SELECT count(*) FROM visualizations WHERE seed_key LIKE 'broken/%') AS charts,
             (SELECT count(*) FROM bundle_sources WHERE name = 'broken') AS sources,
             (SELECT count(*) FROM audit_log WHERE target = 'broken') AS audits`,
        );
        assert.deepEqual(
          Object.values(left.rows[0]).map(Number),
          [0, 0, 0, 0],
        );
      });

      it('writes the audit entry with a successful install', async () => {
        assert.equal((await install({ bundle: small('audited', 'k') })).status, 200);
        const { rowCount } = await (
          await lib.app.appDb()
        ).query(
          `SELECT 1 FROM audit_log WHERE action = 'bundle.install' AND target = 'audited'`,
        );
        assert.equal(rowCount, 1);
      });

      it('rolls a nested transaction back with the outer one', async () => {
        const marker = 'nested_test_list';
        await assert.rejects(
          lib.app.withAppTransaction(async () => {
            await lib.app.transaction(async (client) => {
              await client.query(
                `INSERT INTO lists (name, type, description) VALUES ($1, 'text', '')`,
                [marker],
              );
            });
            // The inner savepoint released; only the outer rollback undoes it.
            const db = await lib.app.appDb();
            assert.equal(
              (await db.query('SELECT 1 FROM lists WHERE name = $1', [marker])).rowCount,
              1,
            );
            throw new Error('abort');
          }),
          /abort/,
        );
        const { rowCount } = await (
          await lib.app.appDb()
        ).query('SELECT 1 FROM lists WHERE name = $1', [marker]);
        assert.equal(rowCount, 0);
      });

      it('records a normalised URL source, so a URL preview after a URL install is no conflict', async () => {
        const { sourceOf } = await import('../lib/bundles/request');
        const { installBundle, planInstall, bundleDigest } = await import(
          '../lib/bundles/install'
        );
        const { parseBundle } = await import('../lib/bundles/format');
        const secret = 'https://user:pw@example.com/b.json?token=abc#sha256=' + 'a'.repeat(64);
        const source = sourceOf({ url: secret });
        assert.equal(source, 'https://example.com/b.json');
        assert.equal(sourceOf({ url: ' https://example.com/b.json ' }), source);
        assert.equal(sourceOf({ bundle: {}, url: secret }), 'inline');
        const parsed = parseBundle(small('fromurl', 'k'));
        const { rows } = await (
          await lib.app.appDb()
        ).query<{ id: string }>('SELECT id FROM users LIMIT 1');
        await installBundle(
          parsed,
          { userId: rows[0].id, username: 'x', email: null, role: 'admin' },
          { digest: bundleDigest(parsed), source },
        );
        const stored = await (
          await lib.app.appDb()
        ).query<{ source: string }>(
          `SELECT source FROM bundle_sources WHERE name = 'fromurl'`,
        );
        assert.equal(stored.rows[0].source, 'https://example.com/b.json');
        const again = await planInstall(
          parsed,
          sourceOf({ url: 'https://example.com/b.json?x=1#sha256=' + 'b'.repeat(64) }),
        );
        assert.equal(again.sourceChanged, undefined);
        assert.equal(again.conflicts, 0);
      });

      it('tells when the file a bundle came from has changed', async () => {
        const { bundleUpdates } = await import('../lib/bundles/updates');
        const { installBundle, bundleDigest } = await import(
          '../lib/bundles/install'
        );
        const { parseBundle } = await import('../lib/bundles/format');
        const db = await lib.app.appDb();
        const { rows } = await db.query<{ id: string }>(
          'SELECT id FROM users LIMIT 1',
        );
        const source = 'https://example.com/watched.json';
        const save = (file: Json, from?: string) => {
          const parsed = parseBundle(file);
          return installBundle(
            parsed,
            { userId: rows[0].id, username: 'x', email: null, role: 'admin' },
            { digest: bundleDigest(parsed), source: from },
          );
        };
        const file = small('watched', 'k');
        await save(file, source);
        await save(small('sent', 'k'));
        const check = async (answer: () => unknown, name = 'watched') =>
          (
            await bundleUpdates(async (url) => {
              if (url !== source) throw new Error('not asked about');
              return answer();
            })
          ).find((entry) => entry.name === name);

        const current = { name: 'watched', source, state: 'current' };
        const available = { ...current, state: 'available' };
        assert.deepEqual(await check(() => file), current);
        assert.deepEqual(await check(() => file, 'sent'), {
          name: 'sent',
          source: null,
          state: 'unknown',
        });
        const newer = {
          ...file,
          queries: [{ ...(file.queries[0] as Json), sql: 'SELECT 2 AS one' }],
        };
        assert.deepEqual(await check(() => newer), available);

        // An edit made here is not an update of the file.
        await db.query(`UPDATE queries SET title = 'Mine' WHERE slug = 'watched-q'`);
        assert.deepEqual(await check(() => file), current);
        await db.query(`UPDATE queries SET title = 'Q' WHERE slug = 'watched-q'`);

        // Imported before the digest was kept: by what it would change.
        await db.query(`UPDATE bundle_sources SET digest = NULL WHERE name = 'watched'`);
        assert.deepEqual(await check(() => file), current);
        assert.deepEqual(await check(() => newer), available);

        // Without a digest too, an edit made here is told from a newer file.
        await db.query(`UPDATE queries SET title = 'Mine' WHERE slug = 'watched-q'`);
        assert.deepEqual(await check(() => file), current);
        assert.deepEqual(await check(() => newer), available);
        await db.query(`UPDATE queries SET title = 'Q' WHERE slug = 'watched-q'`);

        const failed = await check(() => {
          throw new Error('404');
        });
        assert.deepEqual(failed, { ...current, state: 'unknown', error: '404' });
        assert.equal(
          (await check(() => small('other', 'k')))?.error,
          'The file there is now the bundle "other"',
        );

        const route = await import('../app/api/v1/bundles/updates/route');
        const anonymous = await route.GET(
          request('GET', '/api/v1/bundles/updates'),
          undefined,
        );
        assert.equal(anonymous.status, 401);
      });

      it('refuses a stray use of a transaction after it ended', async () => {
        let late: Promise<unknown> | undefined;
        await lib.app.withAppTransaction(async () => {
          const db = await lib.app.appDb();
          late = new Promise((resolve) =>
            setTimeout(() => resolve(db.query('SELECT 1')), 50),
          );
        });
        await assert.rejects(late!, /already ended/);
        await assert.rejects(
          (async () => {
            const stale = await lib.app.withAppTransaction(() => lib.app.appDb());
            return stale.query('SELECT 1');
          })(),
          /already ended/,
        );
      });

      it('refuses an import without the previewed digest', async () => {
        const response = await post(routes.bundles, '/api/v1/bundles', {
          bundle: small('nodigest', 'k'),
        });
        assert.equal(response.status, 400);
        const { installBundle } = await import('../lib/bundles/install');
        const { parseBundle } = await import('../lib/bundles/format');
        await assert.rejects(
          installBundle(
            parseBundle(small('nodigest', 'k')),
            { userId: '', username: 'x', email: null, role: 'admin' },
            {} as never,
          ),
          /previewed/,
        );
      });
    });

    describe('update preview', () => {
      const demo = (sql: string, extra: Json = {}) => ({
        format: 'cairn-bundle',
        version: 1,
        name: 'demo',
        title: 'Demo',
        queries: [
          { slug: 'demo-a', title: 'A', kind: 'query', sql },
          { slug: 'demo-b', title: 'B', kind: 'query', sql: 'SELECT 2 AS two' },
        ],
        charts: [
          {
            key: 'a',
            query: 'demo-a',
            title: 'A chart',
            type: 'table',
            config: {},
          },
        ],
        dashboards: [
          {
            slug: 'demo',
            title: 'Demo',
            widgets: [
              { kind: 'visualization', chart: 'a', width: 6, height: 200 },
            ],
          },
        ],
        ...extra,
      });
      const plan = async (bundle: unknown, path = '/api/v1/bundles/preview') =>
        (await body<{ plan: Plan }>(await post(routes.preview, path, { bundle })))
          .plan;
      const actions = (shown: Plan) =>
        Object.fromEntries(
          shown.items.map((item) => [`${item.kind}:${item.name}`, item.action]),
        );

      it('is all new on a first install, then all unchanged', async () => {
        const first = await plan(demo('SELECT 1 AS one'));
        assert.ok(first.items.every((item) => item.action === 'create'));
        assert.equal((await install({ bundle: demo('SELECT 1 AS one') })).status, 200);
        const again = await plan(demo('SELECT 1 AS one'));
        assert.ok(again.items.every((item) => item.action === 'unchanged'));
        assert.ok(again.items.every((item) => !item.localEdit));
      });

      it('shows a changed query and chart as updates, not local edits', async () => {
        const changed = demo('SELECT 3 AS three');
        changed.charts[0].title = 'Renamed';
        const shown = await plan(changed);
        assert.deepEqual(actions(shown), {
          'query:demo-a': 'update',
          'query:demo-b': 'unchanged',
          'chart:a': 'update',
          'dashboard:demo': 'unchanged',
        });
        const query = shown.items.find((item) => item.name === 'demo-a');
        assert.deepEqual(query?.sql, {
          before: 'SELECT 1 AS one',
          after: 'SELECT 3 AS three',
        });
        assert.ok(shown.items.every((item) => !item.localEdit));
        const chart = shown.items.find((item) => item.kind === 'chart');
        assert.deepEqual(chart?.changes, [
          { field: 'title', before: 'A chart', after: 'Renamed' },
        ]);
      });

      it('flags a local edit, and keeps it when asked', async () => {
        const saved = await routes.versions.POST(
          request('POST', '/api/v1/queries/demo-a/versions', {
            cookie,
            body: { sql: 'SELECT 10 AS ten' },
          }),
          context({ slug: 'demo-a' }),
        );
        assert.ok(saved.status < 300);
        const incoming = demo('SELECT 1 AS one');
        const shown = await plan(incoming);
        assert.equal(
          shown.items.find((item) => item.name === 'demo-a')?.localEdit,
          true,
        );
        assert.equal(shown.items.filter((item) => item.localEdit).length, 1);
        const edited = async (bundle: unknown) =>
          (await plan(bundle)).items.find((item) => item.name === 'demo-a')
            ?.onlyHere ?? false;
        // Still what the bundle installed, so only the edit differs.
        const newer = demo('SELECT 4 AS four');
        assert.equal(await edited(newer), false);

        // Keeping it leaves the editor's version; the rest is installed.
        const kept = await post(routes.preview, '/api/v1/bundles/preview', {
          bundle: incoming,
        });
        const { plan: previewed } = await body<{ plan: { digest: string } }>(
          kept,
        );
        const refused = await post(routes.bundles, '/api/v1/bundles', {
          bundle: incoming,
          digest: previewed.digest,
          keep: ['query:demo-b'],
        });
        assert.equal(refused.status, 400);
        const done = await post(routes.bundles, '/api/v1/bundles', {
          bundle: incoming,
          digest: previewed.digest,
          keep: ['query:demo-a'],
        });
        assert.equal(done.status, 200);
        const { rows } = await (
          await lib.app.appDb()
        ).query<{ sql: string }>(
          `SELECT v.sql FROM queries q JOIN query_versions v ON v.id = q.current_version_id
           WHERE q.slug = 'demo-a'`,
        );
        assert.equal(rows[0].sql, 'SELECT 10 AS ten');
        // Weighed against this version: a conflict again only with a newer one.
        assert.equal(await edited(incoming), true);
        assert.equal(await edited(newer), false);
        // Still a local edit next time, until it is overwritten.
        const next = await plan(incoming);
        assert.equal(
          next.items.find((item) => item.name === 'demo-a')?.localEdit,
          true,
        );
        assert.equal(
          (await install({ bundle: incoming })).status,
          200,
        );
        const after = await plan(incoming);
        assert.ok(after.items.every((item) => item.action === 'unchanged'));
      });

      it('flags an edited chart and dashboard, and lists what the update drops', async () => {
        const db = await lib.app.appDb();
        await db.query(
          `UPDATE visualizations SET title = 'Mine' WHERE seed_key = 'demo/a'`,
        );
        await db.query(`UPDATE dashboards SET description = 'mine' WHERE slug = 'demo'`);
        const smaller = demo('SELECT 1 AS one');
        smaller.queries = smaller.queries.filter((query) => query.slug === 'demo-a');
        const shown = await plan(smaller);
        assert.deepEqual(actions(shown), {
          'query:demo-a': 'unchanged',
          'chart:a': 'update',
          'dashboard:demo': 'update',
          'query:demo-b': 'archive',
        });
        assert.deepEqual(
          shown.items.filter((item) => item.localEdit).map((item) => item.kind),
          ['chart', 'dashboard'],
        );
      });

      it('does not change anything when previewing', async () => {
        const { rows } = await (
          await lib.app.appDb()
        ).query<{ title: string }>(
          `SELECT title FROM visualizations WHERE seed_key = 'demo/a'`,
        );
        assert.equal(rows[0].title, 'Mine');
      });
    });
  },
);
