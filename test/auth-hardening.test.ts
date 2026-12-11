/**
 * Hardening of the sign-in paths, through the route handlers against a real
 * PostgreSQL database. Skipped without TEST_ADMIN_DATABASE_URL.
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

const ENV_PASSWORD = 'correct horse battery staple';

type Json = Record<string, any>; // oxlint-disable-line typescript/no-explicit-any -- test responses

describe(
  'auth hardening',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let databases: TestDatabases;
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      scheduler: typeof import('../lib/query/scheduler');
      password: typeof import('../lib/auth/password');
      session: typeof import('../lib/auth/session');
    };
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      session: typeof import('../app/api/v1/auth/session/route');
      accept: typeof import('../app/api/v1/auth/accept/route');
      users: typeof import('../app/api/v1/admin/users/route');
      logout: typeof import('../app/api/v1/auth/logout/route');
      ready: typeof import('../app/api/health/ready/route');
      queries: typeof import('../app/api/v1/queries/route');
      query: typeof import('../app/api/v1/queries/[slug]/route');
      dashboards: typeof import('../app/api/v1/dashboards/route');
      dashboard: typeof import('../app/api/v1/dashboards/[slug]/route');
    };
    let admin = '';
    let ip = 0;
    const next = () => `198.51.100.${(ip += 1)}`;

    const json = async (response: Response): Promise<Json> =>
      (await response.json()) as Json;

    const signIn = (
      username: string | undefined,
      password: string,
      options: { ip?: string; cookie?: string } = {},
    ) =>
      routes.login.POST(
        request('POST', '/api/v1/auth/login', {
          ip: options.ip ?? next(),
          cookie: options.cookie,
          body: username ? { username, password } : { password },
        }),
        undefined,
      );

    const whoAmI = async (cookie: string) =>
      (
        await json(
          await routes.session.GET(
            request('GET', '/api/v1/auth/session', { cookie }),
            undefined,
          ),
        )
      ).user;

    /** An editor with a session, made through an invitation link. */
    const join = async (email: string) => {
      const response = await routes.users.POST(
        request('POST', '/api/v1/admin/users', {
          cookie: admin,
          body: { users: [{ email, role: 'editor' }] },
        }),
        undefined,
      );
      const [result] = (await json(response)).results;
      const token = new URL(
        result.link.path,
        'https://cairn.test',
      ).searchParams.get('token');
      const accepted = await routes.accept.POST(
        request('POST', '/api/v1/auth/accept', {
          ip: next(),
          body: { token, password: 'twelve chars ok' },
        }),
        undefined,
      );
      assert.equal(accepted.status, 200);
      return cookieFrom(accepted);
    };

    before(async () => {
      databases = await createTestDatabases('cairn_sec');
      lib = {
        app: await import('../lib/db/app'),
        runner: await import('../lib/query/runner'),
        scheduler: await import('../lib/query/scheduler'),
        password: await import('../lib/auth/password'),
        session: await import('../lib/auth/session'),
      };
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      delete process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH;
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await lib.password.hashPassword(ENV_PASSWORD);
      delete process.env.EXITS;
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        session: await import('../app/api/v1/auth/session/route'),
        accept: await import('../app/api/v1/auth/accept/route'),
        users: await import('../app/api/v1/admin/users/route'),
        logout: await import('../app/api/v1/auth/logout/route'),
        ready: await import('../app/api/health/ready/route'),
        queries: await import('../app/api/v1/queries/route'),
        query: await import('../app/api/v1/queries/[slug]/route'),
        dashboards: await import('../app/api/v1/dashboards/route'),
        dashboard: await import('../app/api/v1/dashboards/[slug]/route'),
      };
      admin = cookieFrom(await signIn(undefined, ENV_PASSWORD));
    });

    after(async () => {
      await lib?.scheduler.releaseLeadership();
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    it('ends the super-admin sessions when its password hash rotates, and only then', async () => {
      const other = await join('survivor@example.org');
      const mine = cookieFrom(await signIn(undefined, ENV_PASSWORD));
      assert.ok(await whoAmI(mine));

      await lib.session.syncEnvUsers();
      assert.ok(await whoAmI(mine), 'same hash: still signed in');

      const rotated = 'a rotated password for the environment account';
      const old = process.env.CAIRN_EDITOR_PASSWORD_HASH;
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await lib.password.hashPassword(rotated);
      try {
        await lib.session.syncEnvUsers();
        assert.equal(await whoAmI(mine), null, 'old session ended');
        assert.equal(await whoAmI(admin), null, 'every session ended');
        assert.ok(await whoAmI(other), 'other accounts keep theirs');
        assert.equal((await signIn(undefined, rotated)).status, 200);
      } finally {
        process.env.CAIRN_EDITOR_PASSWORD_HASH = old;
        await lib.session.syncEnvUsers();
      }
      admin = cookieFrom(await signIn(undefined, ENV_PASSWORD));
    });

    it('verifies at most the budget of a burst of wrong logins from one address', async () => {
      const address = '203.0.113.200';
      const answers = await Promise.all(
        Array.from({ length: 25 }, () =>
          signIn(undefined, 'wrong password!!', { ip: address }),
        ),
      );
      const statuses = answers.map((response) => response.status);
      assert.equal(statuses.filter((status) => status === 401).length, 10);
      assert.equal(statuses.filter((status) => status === 429).length, 15);
      assert.ok(
        answers.find((r) => r.status === 429)?.headers.get('retry-after'),
      );
      assert.equal(
        (await signIn(undefined, ENV_PASSWORD, { ip: address })).status,
        429,
        'the right password does not get past the throttle either',
      );
      assert.equal(
        (await signIn(undefined, ENV_PASSWORD, { ip: next() })).status,
        200,
        'other addresses are not affected',
      );
    });

    it('answers a throttled address without waiting for the global login lock', async () => {
      const address = '203.0.113.201';
      const db = await lib.app.appDb();
      await db.query(
        `INSERT INTO login_attempts (ip, username, succeeded)
         SELECT $1, 'admin', FALSE FROM generate_series(1, 10)`,
        [address],
      );
      const holder = await db.connect();
      try {
        await holder.query('BEGIN');
        await holder.query('SELECT pg_advisory_xact_lock($1, hashtext($2))', [
          0x63_72_6e_6c,
          'global',
        ]);
        const timeout = Symbol('timeout');
        const flood = Promise.all(
          Array.from({ length: 25 }, () =>
            signIn(undefined, 'wrong password!!', { ip: address }),
          ),
        );
        const answers = await Promise.race([
          flood,
          new Promise<symbol>((resolve) =>
            setTimeout(() => resolve(timeout), 5000),
          ),
        ]);
        assert.notEqual(
          answers,
          timeout,
          'the flood is answered while the lock is held',
        );
        assert.ok(
          (answers as Response[]).every((response) => response.status === 429),
        );
      } finally {
        await holder.query('ROLLBACK');
        holder.release();
      }
      assert.equal(
        (await signIn(undefined, ENV_PASSWORD, { ip: next() })).status,
        200,
        'another address signs in once the lock is free',
      );
    });

    it('records a successful login as succeeded', async () => {
      const address = next();
      assert.equal(
        (await signIn(undefined, ENV_PASSWORD, { ip: address })).status,
        200,
      );
      const db = await lib.app.appDb();
      const { rows } = await db.query(
        'SELECT succeeded FROM login_attempts WHERE ip = $1',
        [address],
      );
      assert.deepEqual(rows, [{ succeeded: true }]);
    });

    it('ends the session the browser already holds when it signs in again', async () => {
      const first = cookieFrom(await signIn(undefined, ENV_PASSWORD));
      assert.ok(await whoAmI(first));
      const second = cookieFrom(
        await signIn(undefined, ENV_PASSWORD, { cookie: first }),
      );
      assert.ok(await whoAmI(second));
      assert.equal(await whoAmI(first), null);
    });

    it('refuses a dead link before looking at the password, and limits spending links', async () => {
      const spend = (token: string | null, password: string, address: string) =>
        routes.accept.POST(
          request('POST', '/api/v1/auth/accept', {
            ip: address,
            body: { token, password },
          }),
          undefined,
        );
      // A short password would be a 400 for a live link: a 404 shows the link
      // was checked first, so nothing was hashed for it.
      assert.equal((await spend('nope', 'short', next())).status, 404);
      assert.equal(
        (await spend('nope', 'long enough password', next())).status,
        404,
      );

      const address = '203.0.113.201';
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const response = await spend('nope', 'long enough password', address);
        statuses.push(response.status);
      }
      assert.deepEqual(statuses.slice(0, 10), Array(10).fill(404));
      assert.deepEqual(statuses.slice(10), [429, 429]);
      assert.equal(
        (await spend('nope', 'long enough password', next())).status,
        404,
        'other addresses have their own budget',
      );
    });

    it('lists the data sources of the readiness probe to editors only', async () => {
      const anonymous = await routes.ready.GET(
        request('GET', '/api/health/ready'),
        undefined,
      );
      assert.equal(anonymous.status, 200);
      const summary = await json(anonymous);
      assert.equal(summary.status, 'ready');
      assert.deepEqual(summary.sources, { ok: 1, total: 1 });
      assert.ok(!JSON.stringify(summary).includes('jura'));

      const editor = await json(
        await routes.ready.GET(
          request('GET', '/api/health/ready', { cookie: admin }),
          undefined,
        ),
      );
      assert.deepEqual(editor.sources, { jura: 'ok' });
    });

    it('records a change of visibility, and only a real one', async () => {
      const send = (
        route: typeof routes.query.PATCH,
        path: string,
        slug: string,
        body: unknown,
      ) =>
        route(
          request('PATCH', path, { cookie: admin, body }),
          context({ slug }),
        );
      const created = await routes.queries.POST(
        request('POST', '/api/v1/queries', {
          cookie: admin,
          body: { slug: 'vis-q', title: 'Q', sql: 'SELECT 1 AS one' },
        }),
        undefined,
      );
      assert.equal(created.status, 201);
      const board = await routes.dashboards.POST(
        request('POST', '/api/v1/dashboards', {
          cookie: admin,
          body: { slug: 'vis-d', title: 'D' },
        }),
        undefined,
      );
      assert.equal(board.status, 201);

      const entries = async (action: string, target: string) =>
        (
          await (
            await lib.app.appDb()
          ).query(
            'SELECT actor, detail FROM audit_log WHERE action = $1 AND target = $2 ORDER BY id',
            [action, target],
          )
        ).rows;

      for (const [route, path, slug, action] of [
        [
          routes.query.PATCH,
          '/api/v1/queries/vis-q',
          'vis-q',
          'query.visibility',
        ],
        [
          routes.dashboard.PATCH,
          '/api/v1/dashboards/vis-d',
          'vis-d',
          'dashboard.visibility',
        ],
      ] as const) {
        const first = await send(route, path, slug, { visibility: 'public' });
        assert.equal(first.status, 200);
        const [entry] = await entries(action, slug);
        assert.equal(entry.actor, 'super-admin');
        assert.deepEqual(entry.detail, {
          from: (await entries(action, slug))[0].detail.from,
          to: 'public',
        });
        await send(route, path, slug, { visibility: 'public' });
        await send(route, path, slug, { title: 'Renamed' });
        assert.equal(
          (await entries(action, slug)).length,
          1,
          'no change, no entry',
        );
        await send(route, path, slug, { visibility: 'private' });
        const all = await entries(action, slug);
        assert.deepEqual(all[1].detail, { from: 'public', to: 'private' });
      }
    });

    it('keeps successful logins for 90 days and failed ones for a day', async () => {
      const db = await lib.app.appDb();
      await db.query(
        `INSERT INTO login_attempts (ip, username, succeeded, attempted_at) VALUES
           ('192.0.2.1', 'prune-test', TRUE, now() - interval '10 days'),
           ('192.0.2.2', 'prune-test', TRUE, now() - interval '100 days'),
           ('192.0.2.3', 'prune-test', FALSE, now() - interval '2 days'),
           ('192.0.2.4', 'prune-test', FALSE, now() - interval '1 hour')`,
      );
      await lib.session.pruneAuthState();
      const { rows } = await db.query<{ ip: string }>(
        `SELECT ip FROM login_attempts WHERE username = 'prune-test' ORDER BY ip`,
      );
      assert.deepEqual(
        rows.map((row) => row.ip),
        ['192.0.2.1', '192.0.2.4'],
      );
    });

    it('treats a cookie with malformed percent-encoding as no session', async () => {
      for (const cookie of ['cairn_session=%', 'cairn_session=%E0%A4%A']) {
        const guarded = await routes.users.GET(
          request('GET', '/api/v1/admin/users', { cookie }),
          undefined,
        );
        assert.equal(guarded.status, 401, 'refused, not a server error');
        const loggedOut = await routes.logout.POST(
          request('POST', '/api/v1/auth/logout', { cookie }),
          undefined,
        );
        assert.equal(loggedOut.status, 200);
      }
    });
  },
);
