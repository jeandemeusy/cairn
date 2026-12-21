/**
 * The Data view's route: what each audience is told about where a dashboard's
 * charts come from, against real PostgreSQL. Skipped without
 * TEST_ADMIN_DATABASE_URL.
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

const ADMIN_PASSWORD = 'correct horse battery staple';
const VIEWER_PASSWORD = 'a viewer reads, an editor edits';

type Json = Record<string, any>; // oxlint-disable-line typescript/no-explicit-any -- test responses

describe(
  'dashboard provenance',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      password: typeof import('../lib/auth/password');
    };
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      queries: typeof import('../app/api/v1/queries/route');
      visualizations: typeof import('../app/api/v1/queries/[slug]/visualizations/route');
      dashboards: typeof import('../app/api/v1/dashboards/route');
      widgets: typeof import('../app/api/v1/dashboards/[slug]/widgets/route');
      provenance: typeof import('../app/api/v1/dashboards/[slug]/provenance/route');
      charts: typeof import('../app/api/v1/visualizations/route');
    };
    const cookies: Record<string, string | undefined> = {};
    let ip = 0;
    const next = () => `198.51.101.${(ip += 1)}`;
    const charts: Record<string, string> = {};

    const as = (who: string | undefined, slug: string) =>
      routes.provenance.GET(
        request('GET', `/api/v1/dashboards/${slug}/provenance`, {
          cookie: who ? cookies[who] : undefined,
          ip: next(),
        }),
        context({ slug }),
      );
    const read = async (who: string | undefined, slug: string) => {
      const response = await as(who, slug);
      assert.equal(response.status, 200);
      const body = (await response.json()) as { charts: Json[] };
      return Object.fromEntries(body.charts.map((chart) => [chart.title, chart]));
    };

    before(async () => {
      const databases = await createTestDatabases('cairn_prov');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      lib = {
        app: await import('../lib/db/app'),
        runner: await import('../lib/query/runner'),
        password: await import('../lib/auth/password'),
      };
      process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH = await lib.password.hashPassword(ADMIN_PASSWORD);
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        queries: await import('../app/api/v1/queries/route'),
        visualizations: await import('../app/api/v1/queries/[slug]/visualizations/route'),
        dashboards: await import('../app/api/v1/dashboards/route'),
        widgets: await import('../app/api/v1/dashboards/[slug]/widgets/route'),
        provenance: await import('../app/api/v1/dashboards/[slug]/provenance/route'),
        charts: await import('../app/api/v1/visualizations/route'),
      };
      const db = await lib.app.appDb();
      await db.query(
        `INSERT INTO users (username, display_name, password_hash, role)
         VALUES ('reader', 'Reader', $1, 'viewer')`,
        [await lib.password.hashPassword(VIEWER_PASSWORD)],
      );
      const signIn = async (body: Json) => {
        const response = await routes.login.POST(
          request('POST', '/api/v1/auth/login', { ip: next(), body }),
          undefined,
        );
        assert.equal(response.status, 200);
        return cookieFrom(response);
      };
      cookies.admin = await signIn({ password: ADMIN_PASSWORD });
      cookies.viewer = await signIn({ username: 'reader', password: VIEWER_PASSWORD });

      const post = async (handler: { POST: Function }, path: string, body: Json, params?: Json) => { // oxlint-disable-line typescript/no-unsafe-function-type -- route handlers differ
        const response = (await handler.POST(
          request('POST', path, { cookie: cookies.admin, body }),
          params ? context(params) : undefined,
        )) as Response;
        assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
        return (await response.json()) as Json;
      };
      const query = (slug: string, visibility: string, extra: Json = {}) =>
        post(routes.queries, '/api/v1/queries', {
          slug,
          title: `Title of ${slug}`,
          sql: `SELECT 'SECRET-SQL-${slug}' AS leaked`,
          visibility,
          ...extra,
        });
      await query('open', 'public', { refreshSeconds: 900 });
      await query('hush', 'private');
      await query('link', 'unlisted');
      await query('old', 'public');
      for (const slug of ['open', 'hush', 'link', 'old']) {
        const made = await post(
          routes.visualizations,
          `/api/v1/queries/${slug}/visualizations`,
          {
            title: `Chart on ${slug}`,
            type: 'table',
            config: { steps: [], encoding: {} },
          },
          { slug },
        );
        charts[slug] = made.visualization.id;
      }
      await post(routes.dashboards, '/api/v1/dashboards', {
        slug: 'board',
        title: 'board',
        visibility: 'public',
      });
      await post(routes.dashboards, '/api/v1/dashboards', {
        slug: 'closed',
        title: 'closed',
        visibility: 'private',
      });
      for (const slug of ['board', 'closed']) {
        const response = await routes.widgets.PUT(
          request('PUT', `/api/v1/dashboards/${slug}/widgets`, {
            cookie: cookies.admin,
            body: {
              widgets: [
                { kind: 'text', text: 'Intro', width: 12, height: 80 },
                ...['open', 'hush', 'link', 'old'].map((query) => ({
                  kind: 'visualization',
                  visualization: charts[query],
                  width: 6,
                  height: 200,
                })),
              ],
            },
          }),
          context({ slug }),
        );
        assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      }
      await db.query(
        `UPDATE queries SET archived_at = now() WHERE slug = 'old'`,
      );
    });

    after(async () => {
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    it('lists only the charts, not the text tiles', async () => {
      assert.deepEqual(Object.keys(await read(undefined, 'board')).sort(), [
        'Chart on hush',
        'Chart on link',
        'Chart on old',
        'Chart on open',
      ]);
    });

    it('shows the public the public queries and hides the rest', async () => {
      const shown = await read(undefined, 'board');
      assert.equal(shown['Chart on open'].state, 'ok');
      assert.equal(shown['Chart on open'].query.title, 'Title of open');
      assert.match(shown['Chart on open'].query.href, /^\/settings\/lineage\?focus=query%3Aopen$/);
      assert.deepEqual(shown['Chart on open'].sources, [{ id: 'jura', label: 'Jura' }]);
      assert.equal(shown['Chart on open'].refreshSeconds, 900);
      // An unlisted query is readable but is not in the public lineage.
      assert.equal(shown['Chart on link'].state, 'ok');
      assert.equal(shown['Chart on link'].query.href, null);
      for (const title of ['Chart on hush', 'Chart on old']) {
        assert.deepEqual(shown[title], { id: shown[title].id, title, state: 'private' });
      }
    });

    it('does not list a chart of an unlisted query to the public, but serves it by its link', async () => {
      const titlesOf = async (response: Response) => {
        assert.equal(response.status, 200);
        const { visualizations } = (await response.json()) as Json;
        return (visualizations as Json[]).map((chart) => chart.title as string).sort();
      };
      const titles = async (path: string, who?: string) =>
        titlesOf(
          (await routes.charts.GET(
            request('GET', path, { cookie: who ? cookies[who] : undefined }),
            context({}),
          )) as Response,
        );
      const listed = await titles('/api/v1/visualizations');
      assert.ok(listed.includes('Chart on open'));
      assert.ok(!listed.includes('Chart on link'), JSON.stringify(listed));
      assert.ok(!listed.includes('Chart on hush'));
      assert.deepEqual(
        await titlesOf(
          (await routes.visualizations.GET(
            request('GET', '/api/v1/queries/link/visualizations'),
            context({ slug: 'link' }),
          )) as Response,
        ),
        ['Chart on link'],
      );
      assert.ok((await titles('/api/v1/visualizations', 'viewer')).includes('Chart on link'));
    });

    it('shows a viewer private queries, linked, but not archived ones', async () => {
      const shown = await read('viewer', 'board');
      assert.equal(shown['Chart on hush'].state, 'ok');
      assert.equal(shown['Chart on hush'].query.title, 'Title of hush');
      assert.ok(shown['Chart on hush'].query.href);
      assert.ok(shown['Chart on link'].query.href);
      assert.equal(shown['Chart on old'].state, 'private');
    });

    it('shows an editor everything, an archived query unlinked', async () => {
      const shown = await read('admin', 'board');
      assert.equal(shown['Chart on old'].state, 'ok');
      assert.equal(shown['Chart on old'].query.href, null);
    });

    it('never carries SQL, errors or ids of hidden queries', async () => {
      for (const who of [undefined, 'viewer', 'admin']) {
        const text = JSON.stringify(await read(who, 'board'));
        assert.doesNotMatch(text, /SECRET-SQL|SELECT|error/i, String(who));
      }
      const publicText = JSON.stringify(await read(undefined, 'board'));
      assert.doesNotMatch(publicText, /Title of (hush|old)/);
      assert.doesNotMatch(publicText, /"slug":"(hush|old)"/);
    });

    it('is as private as the dashboard', async () => {
      assert.equal((await as(undefined, 'closed')).status, 404);
      assert.equal((await as('viewer', 'closed')).status, 200);
      assert.equal((await as(undefined, 'nope')).status, 404);
    });

    it('lets only the public answer be cached by others', async () => {
      assert.match((await as(undefined, 'board')).headers.get('cache-control') ?? '', /public/);
      for (const who of ['viewer', 'admin']) {
        const control = (await as(who, 'board')).headers.get('cache-control') ?? '';
        assert.doesNotMatch(control, /public/, who);
      }
      assert.equal((await as('viewer', 'closed')).headers.get('cache-control'), 'no-store');
    });
  },
);
