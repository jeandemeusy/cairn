/**
 * The bundles under examples/ can be imported. Whatever else they hold is
 * theirs to change: this only fails on a file that Cairn itself refuses.
 * Skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';

import { adminUrl, cookieFrom, createTestDatabases, request } from './support';

const PASSWORD = 'correct horse battery staple';
const folder = new URL('../examples/bundles/', import.meta.url);

describe(
  'example bundles',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let post: (
      path: '/api/v1/bundles' | '/api/v1/bundles/preview',
      body: unknown,
    ) => Promise<Response>;

    before(async () => {
      const databases = await createTestDatabases('cairn_ex');
      const password = await import('../lib/auth/password');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await password.hashPassword(PASSWORD);
      const login = await import('../app/api/v1/auth/login/route');
      const routes = {
        '/api/v1/bundles': await import('../app/api/v1/bundles/route'),
        '/api/v1/bundles/preview': await import(
          '../app/api/v1/bundles/preview/route'
        ),
      };
      const cookie = cookieFrom(
        await login.POST(
          request('POST', '/api/v1/auth/login', { body: { password: PASSWORD } }),
          undefined,
        ),
      );
      post = (path, body) =>
        routes[path].POST(request('POST', path, { cookie, body }), undefined);
    });

    after(async () => {
      await (await import('../lib/query/runner')).closeQueryPools();
      await (await import('../lib/db/app')).closeAppDb();
    });

    for (const file of readdirSync(folder).filter((name) => name.endsWith('.json')))
      it(`imports ${file}`, async () => {
        const bundle = JSON.parse(readFileSync(new URL(file, folder), 'utf8'));
        const shown = await post('/api/v1/bundles/preview', { bundle });
        assert.equal(shown.status, 200, await shown.clone().text());
        const { plan } = (await shown.json()) as { plan: { digest: string } };
        const imported = await post('/api/v1/bundles', {
          bundle,
          digest: plan.digest,
          // Two of them may hold an item of the same name.
          replace: true,
        });
        assert.equal(imported.status, 200, await imported.clone().text());
      });
  },
);
