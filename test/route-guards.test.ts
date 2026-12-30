/**
 * Every API route refuses an anonymous request unless it is on one of the two
 * lists below. A new route that is on neither list fails here, so a route can
 * not ship without somebody deciding who may call it. Skipped without
 * TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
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

const apiRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'app',
  'api',
);
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const ADMIN_PASSWORD = 'correct horse battery staple';

/**
 * Routes anyone may call: sign-in and sign-out, the health probes, the list
 * of data sources and the pictures shown on public dashboards. Keys are
 * `METHOD route-directory`, relative to app/api.
 */
const PUBLIC = new Set([
  'GET health/live',
  'GET health/ready',
  'GET v1/auth/accept',
  'POST v1/auth/accept',
  'POST v1/auth/login',
  'POST v1/auth/logout',
  'GET v1/auth/session',
  'GET v1/networks',
  'GET v1/images/[id]',
]);

/**
 * Reads that answer by audience: an anonymous caller gets what is public and
 * a not-found for the rest. Counting a dashboard's opening goes by the same rule.
 */
const BY_AUDIENCE = new Set([
  'GET v1/dashboard-folders',
  'GET v1/dashboards',
  'GET v1/dashboards/[slug]',
  'GET v1/dashboards/[slug]/data',
  'POST v1/dashboards/[slug]/opens',
  'GET v1/dashboards/[slug]/options',
  'GET v1/dashboards/[slug]/provenance',
  'GET v1/dashboards/[slug]/status',
  'GET v1/dashboards/[slug]/views',
  'GET v1/lineage',
  'GET v1/queries',
  'GET v1/queries/[slug]',
  'GET v1/queries/[slug]/dashboards',
  'GET v1/queries/[slug]/dependents',
  'GET v1/queries/[slug]/results',
  'GET v1/queries/[slug]/versions',
  'GET v1/queries/[slug]/visualizations',
  'GET v1/visualizations',
  'GET v1/visualizations/[id]',
  'GET v1/visualizations/[id]/data',
  'GET v1/visualizations/[id]/inputs',
]);

const REFUSED = [401, 403, 404];

function routeFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);
    if (statSync(file).isDirectory()) return routeFiles(file);
    return name === 'route.ts' ? [file] : [];
  });
}

describe(
  'route guards',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    const secrets = { query: 'private-query', dashboard: 'private-board' };
    let privateChart = '';
    const calls: Array<{
      key: string;
      file: string;
      directory: string;
      handler: (request: Request, context: unknown) => Promise<Response>;
    }> = [];
    let lib: { app: typeof import('../lib/db/app') };

    before(async () => {
      const databases = await createTestDatabases('cairn_guards');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      lib = { app: await import('../lib/db/app') };
      const password = await import('../lib/auth/password');
      process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH =
        await password.hashPassword(ADMIN_PASSWORD);

      for (const file of routeFiles(apiRoot).sort()) {
        const module = (await import(file)) as Record<string, unknown>;
        const directory = path
          .relative(apiRoot, path.dirname(file))
          .split(path.sep)
          .join('/');
        for (const method of METHODS) {
          if (typeof module[method] !== 'function') continue;
          calls.push({
            key: `${method} ${directory}`,
            file,
            directory,
            handler: module[method] as never,
          });
        }
      }

      // Private things for the audience routes to hold back.
      const login = await import('../app/api/v1/auth/login/route');
      const queries = await import('../app/api/v1/queries/route');
      const charts =
        await import('../app/api/v1/queries/[slug]/visualizations/route');
      const dashboards = await import('../app/api/v1/dashboards/route');
      const signedIn = await login.POST(
        request('POST', '/api/v1/auth/login', {
          body: { password: ADMIN_PASSWORD },
        }),
        undefined,
      );
      assert.equal(signedIn.status, 200);
      const cookie = cookieFrom(signedIn);
      const query = await queries.POST(
        request('POST', '/api/v1/queries', {
          cookie,
          body: {
            slug: secrets.query,
            title: 'Private query',
            sql: 'SELECT 1 AS one',
            visibility: 'private',
          },
        }),
        undefined,
      );
      assert.equal(query.status, 201);
      const chart = await charts.POST(
        request('POST', `/api/v1/queries/${secrets.query}/visualizations`, {
          cookie,
          body: {
            title: 'Private chart',
            type: 'table',
            config: { steps: [], encoding: {} },
          },
        }),
        context({ slug: secrets.query }),
      );
      assert.equal(chart.status, 201);
      privateChart = (
        (await chart.json()) as { visualization: { id: string } }
      ).visualization.id;
      const dashboard = await dashboards.POST(
        request('POST', '/api/v1/dashboards', {
          cookie,
          body: {
            slug: secrets.dashboard,
            title: 'Private board',
            visibility: 'private',
          },
        }),
        undefined,
      );
      assert.equal(dashboard.status, 201);
    });

    after(async () => {
      if (lib?.app) await lib.app.closeAppDb();
    });

    /** Fills a route's `[name]` segments with the private item it would name. */
    const addressOf = (directory: string) => {
      const params: Record<string, string> = {};
      const url = directory.replace(/\[(\w+)\]/g, (_, name: string) => {
        params[name] = directory.startsWith('v1/queries')
          ? secrets.query
          : directory.startsWith('v1/dashboards')
            ? secrets.dashboard
            : directory.startsWith('v1/visualizations')
              ? privateChart
              : 'unknown';
        return params[name];
      });
      return { url: `/api/${url}`, params };
    };

    const callAnonymously = (call: (typeof calls)[number]) => {
      const { url, params } = addressOf(call.directory);
      const hasBody = !['GET', 'HEAD', 'DELETE', 'OPTIONS'].includes(
        call.key.split(' ')[0],
      );
      return call.handler(
        request(call.key.split(' ')[0], url, {
          body: hasBody ? {} : undefined,
        }),
        context(params),
      );
    };

    it('finds the routes and the lists name routes that exist', () => {
      assert.ok(calls.length > 50, `only ${calls.length} route methods found`);
      const keys = new Set(calls.map((call) => call.key));
      for (const key of [...PUBLIC, ...BY_AUDIENCE]) {
        assert.ok(keys.has(key), `"${key}" is listed but no such route exists`);
      }
      assert.equal(
        [...PUBLIC].filter((key) => BY_AUDIENCE.has(key)).length,
        0,
        'a route is on both lists',
      );
    });

    it('refuses an anonymous request on every route not listed as public', async () => {
      const wrong: string[] = [];
      for (const call of calls) {
        if (PUBLIC.has(call.key) || BY_AUDIENCE.has(call.key)) continue;
        const response = await callAnonymously(call);
        // A guarded route refuses before it looks anything up: 404 here would
        // mean the guard runs after the lookup, or is missing.
        if (![401, 403].includes(response.status)) {
          wrong.push(
            `${call.key} answered ${response.status} to an anonymous request. ` +
              `Guard it, or add it to PUBLIC or BY_AUDIENCE in test/route-guards.test.ts if that is intended.`,
          );
        }
      }
      assert.deepEqual(wrong, []);
    });

    it('answers audience routes without a server error or a cookie, and holds back private items', async () => {
      const wrong: string[] = [];
      for (const call of calls) {
        if (!BY_AUDIENCE.has(call.key)) continue;
        const response = await callAnonymously(call);
        const text = await response.text();
        if (response.status >= 500) wrong.push(`${call.key}: ${response.status}`);
        if (response.headers.get('set-cookie'))
          wrong.push(`${call.key}: sets a cookie`);
        if (call.directory.includes('[') && !REFUSED.includes(response.status))
          wrong.push(`${call.key}: ${response.status} for a private item`);
        for (const secret of [
          secrets.query,
          secrets.dashboard,
          privateChart,
          'Private query',
          'Private board',
          'Private chart',
        ]) {
          // A refusal may name what was asked for; a success must not.
          if (response.ok && text.includes(secret))
            wrong.push(`${call.key}: shows "${secret}"`);
        }
      }
      assert.deepEqual(wrong, []);
    });

    it('does not set a cookie on the public routes except by signing out', async () => {
      for (const call of calls) {
        if (!PUBLIC.has(call.key) || call.key === 'POST v1/auth/logout')
          continue;
        const response = await callAnonymously(call);
        assert.ok(response.status < 500, `${call.key}: ${response.status}`);
        assert.equal(
          response.headers.get('set-cookie'),
          null,
          `${call.key} set a cookie`,
        );
      }
    });
  },
);
