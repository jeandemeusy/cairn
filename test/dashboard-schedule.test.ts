/**
 * A dashboard's own schedule: what it makes due and how often, against real
 * PostgreSQL. Skipped without TEST_ADMIN_DATABASE_URL.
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

const PASSWORD = 'correct horse battery staple';

type Json = Record<string, any>; // oxlint-disable-line typescript/no-explicit-any -- test responses

describe(
  'dashboard schedule',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let app: typeof import('../lib/db/app');
    let scheduler: typeof import('../lib/query/scheduler');
    let runner: typeof import('../lib/query/runner');
    let dashboard: typeof import('../app/api/v1/dashboards/[slug]/route');
    let cookie: string | undefined;

    const schedule = async (refreshSeconds: unknown, slug = 'board') => {
      const response = await dashboard.PATCH(
        request('PATCH', `/api/v1/dashboards/${slug}`, {
          cookie,
          body: { refreshSeconds },
        }),
        context({ slug }),
      );
      return response.status;
    };
    /** `query on source` of everything a pass runs, however old it is made. */
    const pass = async (age = 0) => {
      const db = await app.appDb();
      await db.query(
        `UPDATE query_results SET attempt_started_at = now() - $1::int * interval '1 second'`,
        [age],
      );
      const { rows: last } = await db.query<{ id: string }>(
        'SELECT coalesce(max(id), 0)::text AS id FROM query_run_history',
      );
      await scheduler.runSchedulerOnce();
      const { rows } = await db.query<{ run: string }>(
        `SELECT q.slug || ' on ' || h.network AS run
         FROM query_run_history h
         JOIN query_versions v ON v.id = h.query_version_id
         JOIN queries q ON q.id = v.query_id
         WHERE h.id > $1::bigint ORDER BY 1`,
        [last[0].id],
      );
      return rows.map((row) => row.run);
    };

    before(async () => {
      const databases = await createTestDatabases('cairn_dsched');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.APP_FRAGMENTS_DATABASE_URL = databases.fragmentsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
        { id: 'other', label: 'Other', databaseUrl: databases.readOnly.jura },
      ]);
      const { hashPassword } = await import('../lib/auth/password');
      process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH = await hashPassword(PASSWORD);
      app = await import('../lib/db/app');
      scheduler = await import('../lib/query/scheduler');
      runner = await import('../lib/query/runner');
      dashboard = await import('../app/api/v1/dashboards/[slug]/route');
      const login = await import('../app/api/v1/auth/login/route');
      const queries = await import('../app/api/v1/queries/route');
      const charts =
        await import('../app/api/v1/queries/[slug]/visualizations/route');
      const dashboards = await import('../app/api/v1/dashboards/route');
      const widgets =
        await import('../app/api/v1/dashboards/[slug]/widgets/route');
      const signedIn = await login.POST(
        request('POST', '/api/v1/auth/login', { body: { password: PASSWORD } }),
        undefined,
      );
      cookie = cookieFrom(signedIn);
      const query = async (slug: string, extra: Json) => {
        const response = await queries.POST(
          request('POST', '/api/v1/queries', {
            cookie,
            body: { slug, title: slug, kind: 'query', ...extra },
          }),
          undefined,
        );
        assert.equal(response.status, 201, await response.clone().text());
      };
      await query('base', {
        kind: 'fragment',
        refreshSeconds: 86_400,
        sql: 'SELECT 1 AS n',
      });
      await query('unscheduled', { sql: 'SELECT n FROM {{> base}} AS b' });
      await query('daily', { sql: 'SELECT 2 AS n', refreshSeconds: 86_400 });
      await query('elsewhere', { sql: 'SELECT 3 AS n' });
      const place = async (slug: string, shown: string[], variables: Json[]) => {
        const made = await dashboards.POST(
          request('POST', '/api/v1/dashboards', {
            cookie,
            body: { slug, title: slug, variables },
          }),
          undefined,
        );
        assert.equal(made.status, 201, await made.clone().text());
        const placed: Json[] = [];
        for (const name of shown) {
          const chart = await charts.POST(
            request('POST', `/api/v1/queries/${name}/visualizations`, {
              cookie,
              body: {
                title: name,
                type: 'table',
                config: { steps: [], encoding: {}, options: {} },
              },
            }),
            context({ slug: name }),
          );
          const { visualization } = (await chart.json()) as Json;
          placed.push({
            kind: 'visualization',
            visualization: visualization.id,
            width: 6,
            height: 200,
          });
        }
        const response = await widgets.PUT(
          request('PUT', `/api/v1/dashboards/${slug}/widgets`, {
            cookie,
            body: { widgets: placed },
          }),
          context({ slug }),
        );
        assert.equal(response.status, 200, await response.clone().text());
      };
      const source = { name: 'network', type: 'network' };
      await place('board', ['unscheduled', 'daily'], [
        { ...source, networks: ['jura'] },
      ]);
      await place('wide', ['daily', 'elsewhere'], [source]);
    });

    after(async () => {
      await scheduler?.releaseLeadership();
      await runner?.closeQueryPools();
      await app?.closeAppDb();
    });

    it('leaves each query to its own schedule without one', async () => {
      // `base` is read by a query that runs on jura only.
      assert.deepEqual(await pass(), [
        'base on jura',
        'daily on jura',
        'daily on other',
      ]);
      assert.deepEqual(await pass(700), []);
    });

    it('refreshes all it shows, with the fragments under it, where it is shown', async () => {
      assert.equal(await schedule(600), 200);
      // Never run before, so it is due at once.
      assert.deepEqual(await pass(), ['unscheduled on jura']);
      assert.deepEqual(await pass(500), []);
      assert.deepEqual(await pass(700), [
        'base on jura',
        'daily on jura',
        'unscheduled on jura',
      ]);
    });

    it('lets the shortest interval win, per source', async () => {
      assert.equal(await schedule(300, 'wide'), 200);
      assert.deepEqual(await pass(400), [
        'daily on jura',
        'daily on other',
        'elsewhere on jura',
        'elsewhere on other',
      ]);
      assert.equal(await schedule(null, 'wide'), 200);
    });

    it('stops with the schedule, and refuses a wrong one', async () => {
      for (const wrong of [59, 60.5, '600', 604_801])
        assert.equal(await schedule(wrong), 400, String(wrong));
      assert.equal(await schedule(null), 200);
      assert.deepEqual(await pass(700), []);
    });
  },
);
