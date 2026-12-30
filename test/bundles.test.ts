/**
 * Bundles end to end: import a made-up bundle, import it again, export a
 * dashboard and read it back, and refuse to overwrite what came from
 * elsewhere. Against real PostgreSQL; skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  adminUrl,
  context,
  cookieFrom,
  createTestDatabases,
  request,
} from './support';
import { createShop, customer, shopBundle } from './made-up-shop';
import { fragmentsNamed, listsNamed } from '../lib/bundles/format';

it('recognizes lists read as labeled entries for bundle dependencies', () => {
  assert.deepEqual(listsNamed("SELECT {{list:exits:names}} -- {{list:ignored:names}}\n WHERE 'x' = ANY({{list:regions:values}})"), ['exits', 'regions']);
});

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
      example = shopBundle();
      await createShop(databases.readOnly.jura);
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
         WHERE bundle = 'shop' AND archived_at IS NULL`,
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
            'shop',
            (example.dashboards as Array<{ slug: string }>)
              .map((dashboard) => dashboard.slug)
              .sort(),
          ],
        ],
      );
    });

    it('plans the bundle as all unchanged against itself', async () => {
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
           SELECT visibility FROM queries WHERE bundle = 'shop'
           UNION ALL SELECT visibility FROM dashboards WHERE bundle = 'shop'
         ) AS imported GROUP BY visibility`,
      );
      assert.deepEqual(
        rows.map((row) => row.visibility),
        ['private'],
      );

      // Published here, then imported again: the update keeps it public.
      await db.query(
        "UPDATE dashboards SET visibility = 'public' WHERE slug = 'shop'",
      );
      const again = await install({ bundle: example });
      assert.equal(again.status, 200);
      const kept = await db.query<{ visibility: string }>(
        "SELECT visibility FROM dashboards WHERE slug = 'shop'",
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
        "SELECT slug FROM queries WHERE bundle = 'shop' AND kind = 'query' LIMIT 1",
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
        [chart.key.includes('/') ? chart.key : `shop/${chart.key}`],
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

    it('runs every query it imported', async () => {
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

    it('keeps its charts within two dates, by hour for a day and by day beyond', async () => {
      const charts = example.charts as Array<{ key: string; query: string; type: string; config: Json }>;
      const draw = async (key: string, range: string) => {
        const chart = charts.find((entry) => entry.key === key);
        assert.ok(chart, key);
        const response = await post(routes.chart, '/api/v1/visualizations/preview', {
          query: chart.query,
          type: chart.type,
          config: chart.config,
          network: 'jura',
          vars: { range, customer: customer(1) },
        });
        assert.equal(response.status, 200, `${key}: ${JSON.stringify(await response.clone().json())}`);
        return body<{ columns: Array<{ name: string; type: string }>; rows: unknown[][] }>(response);
      };
      // Nothing was sold on these two days, so nothing may show.
      const before = '2015-01-01..2015-01-02';
      assert.deepEqual((await draw('over-time', before)).rows, []);
      assert.equal((await draw('spent', before)).rows[0][0], null);
      assert.ok(Number((await draw('spent', '2026-03-02..2026-03-05')).rows[0][0]) > 0);

      const day = await draw('over-time', '2026-03-04..2026-03-04');
      assert.deepEqual(day.columns[0], { name: 'period', type: 'timestamptz' });
      const days = await draw('over-time', '2026-03-03..2026-03-06');
      assert.deepEqual(days.columns[0], { name: 'period', type: 'date' });
      assert.equal(days.rows.length, 4);
      // The hours of a day add up to its bar.
      assert.ok(day.rows.length > 1);
      for (const [period] of day.rows)
        assert.match(new Date(String(period)).toISOString(), /^2026-03-04T\d\d:00:00\.000Z$/);
      const total = (rows: unknown[][]) => rows.reduce((sum, row) => sum + Number(row[1]), 0);
      assert.equal(
        total(day.rows),
        total(days.rows.filter((row) => String(row[0]).startsWith('2026-03-04'))),
      );
    });

    it('exports a dashboard with what it links to, fragments first', async () => {
      const response = await routes.exported.GET(
        request('GET', '/api/v1/dashboards/shop/bundle', { cookie }),
        context({ slug: 'shop' }),
      );
      assert.equal(response.status, 200);
      assert.match(
        response.headers.get('content-disposition') ?? '',
        /shop\.cairn\.json/,
      );
      const exported = await body<{
        queries: Array<{ slug: string; kind: string; sql: string }>;
        charts: unknown[];
        dashboards: Array<{ slug: string; firstTab?: string; widgets: Array<{ kind: string; text?: string; width: number; options: { textStyle?: string } }> }>;
      }>(response);
      assert.deepEqual(
        exported.dashboards.map((dashboard) => dashboard.slug),
        ['shop', 'shop-customer', 'shop-stock'],
      );
      assert.equal(exported.charts.length, (example.charts as unknown[]).length);
      // Only the dashboard read in tabs says so.
      assert.deepEqual(
        exported.dashboards.map((dashboard) => dashboard.firstTab),
        ['Overview', undefined, undefined],
      );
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
        request('GET', '/api/v1/dashboards/shop/bundle'),
        context({ slug: 'shop' }),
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
              request('GET', '/api/v1/dashboards/shop/bundle', { cookie }),
              context({ slug: 'shop' }),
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
        (query) => query.slug !== 'latest-sales',
      );
      newer.charts = newer.charts.filter(
        (chart) => chart.key !== 'latest',
      );
      for (const dashboard of newer.dashboards)
        dashboard.widgets = dashboard.widgets.filter(
          (widget) => widget.chart !== 'latest',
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
        ['chart shop/latest', 'query latest-sales'],
      );
      const archivedCount = async () =>
        Number(
          (
            await (
              await lib.app.appDb()
            ).query(
              `SELECT count(*) AS n FROM queries WHERE slug = 'latest-sales' AND archived_at IS NOT NULL`,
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
        `SELECT archived_at IS NOT NULL AS archived FROM queries WHERE slug = 'latest-sales'`,
      );
      assert.equal(rows[0].archived, true);
    });

    it('removes a bundle, keeping what something else still uses', async () => {
      // A query of one's own that inlines one of the bundle's fragments.
      const mine = await post(routes.queries, '/api/v1/queries', {
        slug: 'counts-items',
        title: 'Counts items',
        sql: 'SELECT COUNT(*) AS n FROM {{> items}} AS i',
      });
      assert.equal(mine.status, 201);
      const where = context({ name: 'shop' });
      const { plan } = await body<{ plan: Retirement }>(
        await routes.bundle.GET(
          request('GET', '/api/v1/bundles/shop', { cookie }),
          where,
        ),
      );
      assert.deepEqual(
        plan.keep.map((item) => [item.name, item.reason]),
        [['items', 'read by the query counts-items']],
      );
      assert.ok(
        plan.archive.some(
          (item) => item.kind === 'dashboard' && item.name === 'shop',
        ),
      );
      const remove = () =>
        routes.bundle.DELETE(
          request('DELETE', '/api/v1/bundles/shop', { cookie }),
          where,
        );
      // A failure after the archiving, inside its transaction, undoes it.
      await refuseAudit('bundle.remove', async () => {
        assert.equal((await remove()).status, 500);
        const still = await (
          await lib.app.appDb()
        ).query(
          `SELECT 1 FROM dashboards WHERE bundle = 'shop' AND archived_at IS NULL`,
        );
        assert.ok(still.rowCount);
      });
      const removed = await remove();
      assert.equal(removed.status, 200);
      const logged = await (
        await lib.app.appDb()
      ).query(
        `SELECT detail FROM audit_log WHERE action = 'bundle.remove' AND target = 'shop'`,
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
      const left = listed.bundles.find((entry) => entry.name === 'shop');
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

      it('counts tabs chosen here as an edit of the dashboard', async () => {
        const { PATCH } = await import('../app/api/v1/dashboards/[slug]/route');
        const save = async (firstTab: unknown) => {
          const response = await PATCH(
            request('PATCH', '/api/v1/dashboards/demo', {
              cookie,
              body: { firstTab },
            }),
            context({ slug: 'demo' }),
          );
          return {
            status: response.status,
            ...(await body<{ dashboard?: { firstTab: string | null } }>(response)),
          };
        };
        assert.equal((await save('  Start ')).dashboard?.firstTab, 'Start');
        for (const wrong of ['', ' ', 7, 'x'.repeat(81)])
          assert.equal((await save(wrong)).status, 400);
        const item = (await plan(demo('SELECT 1 AS one'))).items.find(
          (entry) => entry.kind === 'dashboard',
        );
        assert.equal(item?.action, 'update');
        assert.equal(item?.localEdit, true);
        assert.equal((await save(null)).dashboard?.firstTab, null);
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
