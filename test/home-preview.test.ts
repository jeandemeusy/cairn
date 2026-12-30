/**
 * Home's preview draws what the dashboard page would: read through the route
 * handlers against a real PostgreSQL database. Skipped without
 * TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import { loadPreview } from '../app/(studio)/preview';
import {
  adminUrl,
  context,
  cookieFrom,
  createTestDatabases,
  request,
} from './support';

const PASSWORD = 'correct horse battery staple';

type Json = Record<string, any>; // oxlint-disable-line typescript/no-explicit-any -- test responses

describe(
  'home preview',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let admin = '';
    let chart = '';
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      queries: typeof import('../app/api/v1/queries/route');
      run: typeof import('../app/api/v1/queries/[slug]/run/route');
      visualizations: typeof import('../app/api/v1/queries/[slug]/visualizations/route');
      dashboards: typeof import('../app/api/v1/dashboards/route');
      dashboard: typeof import('../app/api/v1/dashboards/[slug]/route');
      widgets: typeof import('../app/api/v1/dashboards/[slug]/widgets/route');
      data: typeof import('../app/api/v1/dashboards/[slug]/data/route');
    };

    const json = async (response: Response): Promise<Json> => {
      const body = (await response.json()) as Json;
      assert.ok(response.ok, JSON.stringify(body));
      return body;
    };

    const get = async <T>(path: string): Promise<T> => {
      const slug = new URL(path, 'https://cairn.test').pathname.split('/')[4];
      const route = path.includes('/data?') ? routes.data : routes.dashboard;
      return (await json(
        await route.GET(
          request('GET', path, { cookie: admin }),
          context({ slug }),
        ),
      )) as T;
    };

    /** A dashboard showing the chart once per entry of `options`. */
    const dashboard = async (
      slug: string,
      variables: unknown[],
      options: object[],
    ) => {
      await json(
        await routes.dashboards.POST(
          request('POST', '/api/v1/dashboards', {
            cookie: admin,
            body: { slug, title: slug, variables },
          }),
          undefined,
        ),
      );
      await json(
        await routes.widgets.PUT(
          request('PUT', `/api/v1/dashboards/${slug}/widgets`, {
            cookie: admin,
            body: {
              widgets: options.map((entry) => ({
                kind: 'visualization',
                visualization: chart,
                width: 6,
                height: 200,
                options: entry,
              })),
            },
          }),
          context({ slug }),
        ),
      );
    };

    const preview = (...slugs: string[]) =>
      loadPreview(
        slugs.map((slug) => ({ slug, title: slug })),
        get,
      );

    before(async () => {
      const databases = await createTestDatabases('cairn_home');
      const password = await import('../lib/auth/password');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
        { id: 'dev', label: 'Dev', databaseUrl: databases.readOnly.dev },
      ]);
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await password.hashPassword(PASSWORD);
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        queries: await import('../app/api/v1/queries/route'),
        run: await import('../app/api/v1/queries/[slug]/run/route'),
        visualizations: await import(
          '../app/api/v1/queries/[slug]/visualizations/route'
        ),
        dashboards: await import('../app/api/v1/dashboards/route'),
        dashboard: await import('../app/api/v1/dashboards/[slug]/route'),
        widgets: await import('../app/api/v1/dashboards/[slug]/widgets/route'),
        data: await import('../app/api/v1/dashboards/[slug]/data/route'),
      };
      admin = cookieFrom(
        await routes.login.POST(
          request('POST', '/api/v1/auth/login', {
            body: { password: PASSWORD },
          }),
          undefined,
        ),
      );
      await json(
        await routes.queries.POST(
          request('POST', '/api/v1/queries', {
            cookie: admin,
            body: { slug: 'one', title: 'one', sql: 'SELECT 1 AS one' },
          }),
          undefined,
        ),
      );
      await json(
        await routes.run.POST(
          request('POST', '/api/v1/queries/one/run', {
            cookie: admin,
            body: { network: 'all' },
          }),
          context({ slug: 'one' }),
        ),
      );
      chart = (
        await json(
          await routes.visualizations.POST(
            request('POST', '/api/v1/queries/one/visualizations', {
              cookie: admin,
              body: {
                title: 'One',
                type: 'number',
                config: {
                  steps: [],
                  encoding: { value: 'one' },
                  options: {},
                },
              },
            }),
            context({ slug: 'one' }),
          ),
        )
      ).visualization.id;
    });

    it('lowercases a text default', async () => {
      await dashboard(
        'lower',
        [
          {
            name: 'client',
            label: 'Client',
            type: 'text',
            lowercase: true,
            default: '0xAbC',
          },
        ],
        [{}],
      );
      assert.equal((await preview('lower'))?.vars.client, '0xabc');
    });

    it('leaves an unrestricted source without default unset', async () => {
      await dashboard(
        'open',
        [{ name: 'network', label: 'Network', type: 'network' }],
        [{ requires: 'network' }, {}],
      );
      const shown = await preview('open');
      assert.equal(shown?.vars.network, undefined);
      assert.equal(shown?.network, 'all');
      assert.equal(shown?.tiles.length, 1);
      assert.equal(shown?.tiles[0].widget.options.requires, undefined);
    });

    it('passes over a dashboard whose allowed sources are not configured', async () => {
      await dashboard(
        'elsewhere',
        [
          {
            name: 'network',
            label: 'Network',
            type: 'network',
            networks: ['missing'],
          },
        ],
        [{}],
      );
      await dashboard('usable', [], [{}]);
      assert.equal(await preview('elsewhere'), null);
      assert.equal((await preview('elsewhere', 'usable'))?.slug, 'usable');
    });

    it('reads only the widgets asked for, ignoring unknown ids', async () => {
      await dashboard('two', [], [{}, {}]);
      const { dashboard: record } = await get<Json>('/api/v1/dashboards/two');
      const id = record.widgets[1].id;
      const data = await get<Json>(
        `/api/v1/dashboards/two/data?widget=${id}&widget=nope`,
      );
      assert.deepEqual(
        data.widgets.map((widget: Json) => widget.id),
        [id],
      );
    });
  },
);
