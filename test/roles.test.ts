/**
 * Roles, through the route handlers against a real PostgreSQL database.
 * Skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  adminUrl,
  context,
  cookieFrom,
  createTestDatabases,
  request,
  type TestDatabases,
} from './support';

const ADMIN_PASSWORD = 'correct horse battery staple';
const VIEWER_PASSWORD = 'a viewer reads, an editor edits';
const EDITOR_PASSWORD = 'an editor edits, a viewer reads';

type Json = Record<string, unknown>;

describe(
  'roles',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let databases: TestDatabases;
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      scheduler: typeof import('../lib/query/scheduler');
      password: typeof import('../lib/auth/password');
    };
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      session: typeof import('../app/api/v1/auth/session/route');
      queries: typeof import('../app/api/v1/queries/route');
      query: typeof import('../app/api/v1/queries/[slug]/route');
      adhoc: typeof import('../app/api/v1/run/route');
      version: typeof import('../app/api/v1/version/route');
    };
    const cookies: Record<string, string> = {};

    const signIn = async (username: string | undefined, password: string) => {
      const response = await routes.login.POST(
        request('POST', '/api/v1/auth/login', {
          body: username ? { username, password } : { password },
        }),
        undefined,
      );
      assert.equal(response.status, 200);
      return cookieFrom(response);
    };

    before(async () => {
      databases = await createTestDatabases('cairn_roles');
      lib = {
        app: await import('../lib/db/app'),
        runner: await import('../lib/query/runner'),
        scheduler: await import('../lib/query/scheduler'),
        password: await import('../lib/auth/password'),
      };
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await lib.password.hashPassword(ADMIN_PASSWORD);
      delete process.env.EXITS;
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        session: await import('../app/api/v1/auth/session/route'),
        queries: await import('../app/api/v1/queries/route'),
        query: await import('../app/api/v1/queries/[slug]/route'),
        adhoc: await import('../app/api/v1/run/route'),
        version: await import('../app/api/v1/version/route'),
      };

      const db = await lib.app.appDb();
      await db.query(
        `INSERT INTO users (username, display_name, password_hash, role)
         VALUES ('reader', 'Reader', $1, 'viewer'), ('writer', 'Writer', $2, 'editor')`,
        [
          await lib.password.hashPassword(VIEWER_PASSWORD),
          await lib.password.hashPassword(EDITOR_PASSWORD),
        ],
      );
      // Each sign-in is its own address, so none of them trips the limit.
      cookies.admin = await signIn(undefined, ADMIN_PASSWORD);
      cookies.viewer = await signIn('reader', VIEWER_PASSWORD);
      cookies.editor = await signIn('writer', EDITOR_PASSWORD);
    });

    after(async () => {
      await lib?.scheduler.releaseLeadership();
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    const create = (cookie: string, slug: string, visibility: string) =>
      routes.queries.POST(
        request('POST', '/api/v1/queries', {
          cookie,
          body: { slug, title: slug, sql: 'SELECT 1 AS one', visibility },
        }),
        undefined,
      );

    it('tells who is signed in, with the role', async () => {
      for (const [who, role] of [
        ['admin', 'admin'],
        ['editor', 'editor'],
        ['viewer', 'viewer'],
      ]) {
        const response = await routes.session.GET(
          request('GET', '/api/v1/auth/session', { cookie: cookies[who] }),
          undefined,
        );
        const { user } = (await response.json()) as {
          user: { role: string } | null;
        };
        assert.equal(user?.role, role, who);
      }
    });

    it('tells the running version to anyone signed in, never cached', async () => {
      const ask = (cookie?: string) =>
        routes.version.GET(
          request('GET', '/api/v1/version', { cookie }),
          undefined,
        );
      const signedOut = await ask();
      assert.equal(signedOut.status, 401);
      assert.ok(!('version' in ((await signedOut.json()) as Json)));

      const viewer = await ask(cookies.viewer);
      assert.equal(viewer.status, 200);
      assert.equal(viewer.headers.get('cache-control'), 'no-store');
      assert.deepEqual(Object.keys((await viewer.json()) as Json), [
        'version',
        'commit',
      ]);
    });

    it('lets editors and admins change stored state', async () => {
      assert.equal(
        (await create(cookies.admin, 'by-admin', 'public')).status,
        201,
      );
      assert.equal(
        (await create(cookies.editor, 'by-editor', 'private')).status,
        201,
      );
    });

    it('keeps a viewer from changing anything or running SQL', async () => {
      const created = await create(cookies.viewer, 'by-viewer', 'public');
      assert.equal(created.status, 403);
      assert.match(((await created.json()) as Json).error as string, /read/);

      const ran = await routes.adhoc.POST(
        request('POST', '/api/v1/run', {
          cookie: cookies.viewer,
          body: { sql: 'SELECT 1' },
        }),
        undefined,
      );
      assert.equal(ran.status, 403);
    });

    it('still asks anonymous callers to sign in, not just to be an editor', async () => {
      assert.equal(
        (
          await routes.queries.POST(
            request('POST', '/api/v1/queries', {
              body: { slug: 'x', title: 'x', sql: 'SELECT 1' },
            }),
            undefined,
          )
        ).status,
        401,
      );
    });

    it('shows a viewer private content, and an editor archived content too', async () => {
      const slugs = async (cookie?: string, search = '') => {
        const response = await routes.queries.GET(
          request('GET', `/api/v1/queries${search}`, cookie ? { cookie } : {}),
          undefined,
        );
        const { queries } = (await response.json()) as {
          queries: Array<{ slug: string }>;
        };
        return queries.map((query) => query.slug);
      };
      const reader = await slugs();
      assert.ok(reader.includes('by-admin'));
      assert.ok(!reader.includes('by-editor'));
      assert.ok((await slugs(cookies.viewer)).includes('by-editor'));
      assert.ok((await slugs(cookies.editor)).includes('by-editor'));
    });

    it('opens a private query to a viewer and not to the public', async () => {
      const open = (cookie?: string) =>
        routes.query.GET(
          request('GET', '/api/v1/queries/by-editor', cookie ? { cookie } : {}),
          context({ slug: 'by-editor' }),
        );
      assert.equal((await open()).status, 404);
      assert.equal((await open(cookies.viewer)).status, 200);
    });

    it('hides an archived query from a viewer, as from the public', async () => {
      const archived = await routes.query.DELETE(
        request('DELETE', '/api/v1/queries/by-admin', {
          cookie: cookies.admin,
        }),
        context({ slug: 'by-admin' }),
      );
      assert.equal(archived.status, 200);
      const open = (cookie: string) =>
        routes.query.GET(
          request('GET', '/api/v1/queries/by-admin', { cookie }),
          context({ slug: 'by-admin' }),
        );
      assert.equal((await open(cookies.viewer)).status, 404);
      assert.equal((await open(cookies.editor)).status, 200);
    });
  },
);
