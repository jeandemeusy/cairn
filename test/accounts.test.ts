/**
 * Accounts an administrator manages, through the route handlers against a real
 * PostgreSQL database. Skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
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
  'accounts',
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
      accept: typeof import('../app/api/v1/auth/accept/route');
      users: typeof import('../app/api/v1/admin/users/route');
      user: typeof import('../app/api/v1/admin/users/[id]/route');
      link: typeof import('../app/api/v1/admin/users/[id]/link/route');
      audit: typeof import('../app/api/v1/admin/audit/route');
      queries: typeof import('../app/api/v1/queries/route');
      own: typeof import('../app/api/v1/auth/password/route');
      tokens: typeof import('../app/api/v1/auth/tokens/route');
      token: typeof import('../app/api/v1/auth/tokens/[id]/route');
    };
    let admin = '';
    let ip = 0;
    const next = () => `198.51.100.${(ip += 1)}`;

    const json = async (response: Response): Promise<Json> =>
      (await response.json()) as Json;

    const signIn = async (username: string | undefined, password: string) =>
      routes.login.POST(
        request('POST', '/api/v1/auth/login', {
          ip: next(),
          body: username ? { username, password } : { password },
        }),
        undefined,
      );

    const invite = async (
      users: Array<{ email: unknown; role: unknown }>,
      cookie = admin,
    ) =>
      routes.users.POST(
        request('POST', '/api/v1/admin/users', { cookie, body: { users } }),
        undefined,
      );

    const tokenOf = (link: { path: string }) =>
      new URL(link.path, 'https://cairn.test').searchParams.get('token');

    const accept = (token: string | null, password: string) =>
      routes.accept.POST(
        request('POST', '/api/v1/auth/accept', {
          ip: next(),
          body: { token, password },
        }),
        undefined,
      );

    /** Invites one address and accepts the link; returns its cookie and id. */
    const join = async (email: string, role: string, password: string) => {
      const [result] = (await json(await invite([{ email, role }]))).results;
      assert.equal(result.ok, true);
      const response = await accept(tokenOf(result.link), password);
      assert.equal(response.status, 200);
      return { cookie: cookieFrom(response), id: result.account.id as string };
    };

    const patch = (id: string, body: unknown, cookie = admin) =>
      routes.user.PATCH(
        request('PATCH', `/api/v1/admin/users/${id}`, { cookie, body }),
        context({ id }),
      );

    const create = (cookie: string, slug: string) =>
      routes.queries.POST(
        request('POST', '/api/v1/queries', {
          cookie,
          body: { slug, title: slug, sql: 'SELECT 1 AS one' },
        }),
        undefined,
      );

    before(async () => {
      databases = await createTestDatabases('cairn_acc');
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
        await lib.password.hashPassword(ENV_PASSWORD);
      delete process.env.EXITS;
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        session: await import('../app/api/v1/auth/session/route'),
        accept: await import('../app/api/v1/auth/accept/route'),
        users: await import('../app/api/v1/admin/users/route'),
        user: await import('../app/api/v1/admin/users/[id]/route'),
        link: await import('../app/api/v1/admin/users/[id]/link/route'),
        audit: await import('../app/api/v1/admin/audit/route'),
        queries: await import('../app/api/v1/queries/route'),
        own: await import('../app/api/v1/auth/password/route'),
        tokens: await import('../app/api/v1/auth/tokens/route'),
        token: await import('../app/api/v1/auth/tokens/[id]/route'),
      };
      admin = cookieFrom(await signIn(undefined, ENV_PASSWORD));
    });

    after(async () => {
      await lib?.scheduler.releaseLeadership();
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    it('keeps account management to administrators', async () => {
      const editor = await join(
        'lead@example.org',
        'editor',
        'twelve chars ok',
      );
      const anonymous = await routes.users.GET(
        request('GET', '/api/v1/admin/users'),
        undefined,
      );
      assert.equal(anonymous.status, 401);
      for (const cookie of [editor.cookie]) {
        assert.equal(
          (
            await routes.users.GET(
              request('GET', '/api/v1/admin/users', { cookie }),
              undefined,
            )
          ).status,
          403,
        );
        assert.equal(
          (await invite([{ email: 'x@example.org', role: 'viewer' }], cookie))
            .status,
          403,
        );
        assert.equal(
          (
            await routes.audit.GET(
              request('GET', '/api/v1/admin/audit', { cookie }),
              undefined,
            )
          ).status,
          403,
        );
      }
    });

    it('invites a list of addresses, each answering for itself', async () => {
      const { results } = await json(
        await invite([
          { email: ' Reader@Example.org ', role: 'viewer' },
          { email: 'not an email', role: 'viewer' },
          { email: 'reader@example.org', role: 'editor' },
          { email: 'other@example.org', role: 'owner' },
        ]),
      );
      assert.equal(results[0].ok, true);
      assert.equal(results[0].account.email, 'reader@example.org');
      assert.equal(results[0].account.role, 'viewer');
      assert.equal(results[0].account.status, 'invited');
      assert.match(results[0].link.path, /^\/accept\?token=[\w-]{40,}$/);
      assert.equal(results[1].ok, false);
      assert.equal(results[2].ok, false);
      assert.match(results[2].error, /twice/);
      assert.equal(results[3].ok, false);
      const again = (
        await json(
          await invite([{ email: 'reader@example.org', role: 'viewer' }]),
        )
      ).results[0];
      assert.match(again.error, /exists/);
    });

    it('lets the owner choose a password from the link, once', async () => {
      const [result] = (
        await json(await invite([{ email: 'new@example.org', role: 'viewer' }]))
      ).results;
      const token = tokenOf(result.link);

      const preview = await routes.accept.GET(
        request('GET', `/api/v1/auth/accept?token=${token}`),
        undefined,
      );
      assert.deepEqual(await json(preview), {
        kind: 'invite',
        email: 'new@example.org',
      });

      assert.equal((await accept(token, 'short')).status, 400);
      assert.equal(
        (await signIn('new@example.org', 'long enough password')).status,
        401,
        'no password yet',
      );

      const accepted = await accept(token, 'long enough password');
      assert.equal(accepted.status, 200);
      const session = await routes.session.GET(
        request('GET', '/api/v1/auth/session', {
          cookie: cookieFrom(accepted),
        }),
        undefined,
      );
      assert.equal((await json(session)).user.role, 'viewer');

      assert.equal((await accept(token, 'another long password')).status, 404);
      assert.equal(
        (
          await routes.accept.GET(
            request('GET', `/api/v1/auth/accept?token=${token}`),
            undefined,
          )
        ).status,
        404,
      );
      assert.equal(
        (await signIn('new@example.org', 'long enough password')).status,
        200,
      );
      assert.equal(
        (await signIn('NEW@example.org ', 'wrong password!!')).status,
        401,
      );
    });

    it('rejects a token that was never issued', async () => {
      assert.equal((await accept('nope', 'long enough password')).status, 404);
      assert.equal((await accept(null, 'long enough password')).status, 404);
    });

    it('refuses an expired link', async () => {
      const [result] = (
        await json(
          await invite([{ email: 'late@example.org', role: 'viewer' }]),
        )
      ).results;
      await (
        await lib.app.appDb()
      ).query("UPDATE user_links SET expires_at = now() - interval '1 minute'");
      assert.equal(
        (await accept(tokenOf(result.link), 'long enough password')).status,
        404,
      );
    });

    it('applies a role change at once', async () => {
      const member = await join(
        'promote@example.org',
        'viewer',
        'long enough password',
      );
      assert.equal((await create(member.cookie, 'by-promoted')).status, 403);
      assert.equal((await patch(member.id, { role: 'editor' })).status, 200);
      assert.equal((await create(member.cookie, 'by-promoted')).status, 201);
      assert.equal((await patch(member.id, { role: 'viewer' })).status, 200);
      assert.equal((await create(member.cookie, 'by-promoted-2')).status, 403);
      assert.equal((await patch(member.id, { role: 'owner' })).status, 400);
      assert.equal((await patch(member.id, {})).status, 400);
    });

    it('disabling ends sessions and blocks sign-in until enabled', async () => {
      const member = await join(
        'leaver@example.org',
        'viewer',
        'long enough password',
      );
      assert.equal((await patch(member.id, { disabled: true })).status, 200);
      const session = await routes.session.GET(
        request('GET', '/api/v1/auth/session', { cookie: member.cookie }),
        undefined,
      );
      assert.equal((await json(session)).user, null);
      assert.equal(
        (await signIn('leaver@example.org', 'long enough password')).status,
        401,
      );
      assert.equal((await patch(member.id, { disabled: false })).status, 200);
      assert.equal(
        (await signIn('leaver@example.org', 'long enough password')).status,
        200,
      );
    });

    it('resets a password with a link, ending the old password and sessions', async () => {
      const member = await join(
        'forgot@example.org',
        'editor',
        'first long password',
      );
      const issued = await routes.link.POST(
        request('POST', `/api/v1/admin/users/${member.id}/link`, {
          cookie: admin,
        }),
        context({ id: member.id }),
      );
      assert.equal(issued.status, 201);
      const { link } = await json(issued);
      assert.equal(link.kind, 'reset');
      const accepted = await accept(tokenOf(link), 'second long password');
      assert.equal(accepted.status, 200);
      assert.equal(
        (await signIn('forgot@example.org', 'first long password')).status,
        401,
      );
      assert.equal(
        (await signIn('forgot@example.org', 'second long password')).status,
        200,
      );
      const old = await routes.session.GET(
        request('GET', '/api/v1/auth/session', { cookie: member.cookie }),
        undefined,
      );
      assert.equal((await json(old)).user, null);
    });

    it('invalidates the earlier link when a new one is issued', async () => {
      const [result] = (
        await json(
          await invite([{ email: 'twice@example.org', role: 'viewer' }]),
        )
      ).results;
      const id = result.account.id as string;
      const fresh = await json(
        await routes.link.POST(
          request('POST', `/api/v1/admin/users/${id}/link`, { cookie: admin }),
          context({ id }),
        ),
      );
      assert.equal(
        (await accept(tokenOf(result.link), 'long enough password')).status,
        404,
      );
      assert.equal(
        (await accept(tokenOf(fresh.link), 'long enough password')).status,
        200,
      );
    });

    it('leaves the environment account to the environment', async () => {
      const { accounts } = await json(
        await routes.users.GET(
          request('GET', '/api/v1/admin/users', { cookie: admin }),
          undefined,
        ),
      );
      const env = accounts.find((account: Json) => account.managedByEnv);
      assert.equal(env.role, 'admin');
      assert.equal((await patch(env.id, { role: 'viewer' })).status, 409);
      assert.equal((await patch(env.id, { disabled: true })).status, 409);
      assert.equal(
        (
          await routes.link.POST(
            request('POST', `/api/v1/admin/users/${env.id}/link`, {
              cookie: admin,
            }),
            context({ id: env.id }),
          )
        ).status,
        409,
      );
    });

    it('never removes the last administrator', async () => {
      const db = await lib.app.appDb();
      const boss = await join(
        'boss@example.org',
        'admin',
        'long enough password',
      );
      // Take the environment account out of the picture.
      await db.query(
        'UPDATE users SET disabled_at = now() WHERE managed_by_env',
      );
      try {
        const demote = await patch(boss.id, { role: 'editor' }, boss.cookie);
        assert.equal(demote.status, 409);
        assert.match((await json(demote)).error, /last administrator/);
        assert.equal(
          (await patch(boss.id, { disabled: true }, boss.cookie)).status,
          409,
        );
      } finally {
        await db.query(
          'UPDATE users SET disabled_at = NULL WHERE managed_by_env',
        );
      }
      // With another administrator around, stepping down is fine.
      assert.equal(
        (await patch(boss.id, { role: 'editor' }, admin)).status,
        200,
      );
    });

    describe('changing your own password', () => {
      const OLD = 'the first long password';
      const NEW = 'the second long password';

      const change = (
        options: { cookie?: string; bearer?: string; ip?: string },
        currentPassword = OLD,
        newPassword = NEW,
      ) =>
        routes.own.POST(
          request('POST', '/api/v1/auth/password', {
            ip: next(),
            ...options,
            body: { currentPassword, newPassword },
          }),
          undefined,
        );

      const who = async (cookie: string) =>
        (
          await json(
            await routes.session.GET(
              request('GET', '/api/v1/auth/session', { cookie }),
              undefined,
            ),
          )
        ).user?.email;

      const makeToken = async (cookie: string) =>
        (
          await json(
            await routes.tokens.POST(
              request('POST', '/api/v1/auth/tokens', { cookie, body: {} }),
              undefined,
            ),
          )
        ).secret as string;

      const useToken = (bearer: string) =>
        routes.tokens.GET(
          request('GET', '/api/v1/auth/tokens', { bearer }),
          undefined,
        );

      const failures = async (ip: string) =>
        Number(
          (
            await (
              await lib.app.appDb()
            ).query(
              'SELECT COUNT(*) AS n FROM login_attempts WHERE ip = $1 AND NOT succeeded',
              [ip],
            )
          ).rows[0].n,
        );

      const linksOf = async (id: string) =>
        (
          await (
            await lib.app.appDb()
          ).query(
            'SELECT 1 FROM user_links WHERE user_id = $1 AND used_at IS NULL',
            [id],
          )
        ).rowCount;

      it('ends everything opened with the old one and keeps this browser', async () => {
        const email = 'changer@example.org';
        const member = await join(email, 'viewer', OLD);
        const other = cookieFrom(await signIn(email, OLD));
        const secret = await makeToken(member.cookie);
        const link = (
          await json(
            await routes.link.POST(
              request('POST', `/api/v1/admin/users/${member.id}/link`, {
                cookie: admin,
              }),
              context({ id: member.id }),
            ),
          )
        ).link;

        const response = await change({ cookie: member.cookie });
        assert.equal(response.status, 200);
        const fresh = cookieFrom(response);
        assert.notEqual(fresh, member.cookie);
        assert.equal(await who(fresh), email);
        assert.equal(await who(member.cookie), undefined);
        assert.equal(await who(other), undefined);
        // The library answers for a dead token by throwing, as the route does.
        assert.equal((await useToken(secret)).status, 401);
        assert.equal(await linksOf(member.id), 0);
        assert.equal((await accept(tokenOf(link), NEW)).status, 404);
        assert.equal((await signIn(email, OLD)).status, 401);
        assert.equal((await signIn(email, NEW)).status, 200);

        const { entries } = await json(
          await routes.audit.GET(
            request('GET', '/api/v1/admin/audit', { cookie: admin }),
            undefined,
          ),
        );
        const entry = entries.find(
          (row: Json) => row.action === 'account.password_change',
        );
        assert.equal(entry.target, email);
        assert.deepEqual(entry.detail, {});
        const text = JSON.stringify(entries);
        for (const secretText of [OLD, NEW, 'scrypt:']) {
          assert.ok(!text.includes(secretText));
        }
      });

      it('refuses an anonymous caller, a token, another origin and a weak password', async () => {
        const email = 'careful@example.org';
        const member = await join(email, 'editor', OLD);
        const secret = await makeToken(member.cookie);
        assert.equal((await change({})).status, 401);
        assert.equal((await change({ bearer: secret })).status, 403);
        const foreign = await routes.own.POST(
          request('POST', '/api/v1/auth/password', {
            cookie: member.cookie,
            origin: 'https://evil.test',
            body: { currentPassword: OLD, newPassword: NEW },
          }),
          undefined,
        );
        assert.equal(foreign.status, 403);
        for (const bad of ['short', 'x'.repeat(1025)]) {
          assert.equal(
            (await change({ cookie: member.cookie }, OLD, bad)).status,
            400,
          );
        }
        assert.equal((await signIn(email, OLD)).status, 200);
        assert.equal((await useToken(secret)).status, 403);
      });

      it('counts a wrong current password towards the login limit', async () => {
        const email = 'guesser@example.org';
        const member = await join(email, 'viewer', OLD);
        const ip = '192.0.2.50';
        const from = { cookie: member.cookie, ip };
        for (let n = 0; n < 10; n += 1) {
          assert.equal((await change(from, 'not the password')).status, 403);
        }
        assert.equal(await failures(ip), 10);
        const locked = await change(from);
        assert.equal(locked.status, 429);
        assert.ok(locked.headers.get('retry-after'));
        // The same counter as the login's, both ways.
        const login = await routes.login.POST(
          request('POST', '/api/v1/auth/login', {
            ip,
            body: { username: email, password: OLD },
          }),
          undefined,
        );
        assert.equal(login.status, 429);
        assert.equal((await signIn(email, OLD)).status, 200);
      });

      it('limits an account to ten requests with the right password a minute', async () => {
        const member = await join('eager@example.org', 'viewer', OLD);
        const from = { cookie: member.cookie };
        // What someone without the password can send does not use them up.
        for (let n = 0; n < 11; n += 1) {
          assert.equal((await change(from, OLD.slice(1), 'short')).status, 400);
        }
        for (let n = 0; n < 5; n += 1) {
          assert.equal((await change(from, 'not the password')).status, 403);
        }
        for (let n = 0; n < 10; n += 1) {
          assert.equal((await change(from, OLD, OLD)).status, 400);
        }
        const limited = await change(from);
        assert.equal(limited.status, 429);
        assert.ok(limited.headers.get('retry-after'));
      });

      it('refuses the current password as the new one, once it is verified', async () => {
        const member = await join('same@example.org', 'viewer', OLD);
        const from = { cookie: member.cookie };
        assert.equal((await change(from, 'not the password', 'not the password')).status, 403);
        assert.equal((await change(from, OLD, OLD)).status, 400);
        assert.equal(await who(member.cookie), 'same@example.org');
      });

      /**
       * Starts `operation` and stops it at its audit entry, the last thing it
       * writes, so it holds the account's row. `racer` starts then, and must
       * wait for it.
       */
      const during = async (
        operation: () => Promise<Response>,
        racer: () => Promise<Response>,
      ) => {
        const db = await lib.app.appDb();
        const holder = await db.connect();
        const waiting = async (count: number) => {
          for (let n = 0; ; n += 1) {
            assert.ok(n < 500, `never ${count} waiting`);
            const { rows } = await db.query(
              `SELECT 1 FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'`,
            );
            if (rows.length >= count) return;
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
        };
        try {
          await holder.query('BEGIN');
          await holder.query('LOCK TABLE audit_log IN EXCLUSIVE MODE');
          const first = operation();
          await waiting(1);
          const second = racer();
          await waiting(2);
          await holder.query('COMMIT');
          return await Promise.all([first, second]);
        } finally {
          await holder.query('ROLLBACK');
          holder.release();
        }
      };

      it('lets no login or token slip past a change, a reset or a disable', async () => {
        type Member = { cookie: string; id: string };
        const operations = {
          change: async (member: Member) => () =>
            change({ cookie: member.cookie }),
          reset: async (member: Member) => {
            const { link } = await json(
              await routes.link.POST(
                request('POST', `/api/v1/admin/users/${member.id}/link`, {
                  cookie: admin,
                }),
                context({ id: member.id }),
              ),
            );
            return () => accept(tokenOf(link), NEW);
          },
          disable: async (member: Member) => () =>
            patch(member.id, { disabled: true }),
        };
        for (const [name, prepare] of Object.entries(operations)) {
          for (const kind of ['login', 'token'] as const) {
            const label = `${kind} during ${name}`;
            const email = `${kind}-${name}@example.org`;
            const member = await join(email, 'viewer', OLD);
            const other = cookieFrom(await signIn(email, OLD));
            const [done, raced] = await during(
              await prepare(member),
              kind === 'login'
                ? () => signIn(email, OLD)
                : () =>
                    routes.tokens.POST(
                      request('POST', '/api/v1/auth/tokens', {
                        cookie: other,
                        body: {},
                      }),
                      undefined,
                    ),
            );
            assert.equal(done.status, 200, label);
            assert.equal(raced.status, 401, label);
            const db = await lib.app.appDb();
            const { rows } = await db.query(
              `SELECT (SELECT COUNT(*) FROM sessions WHERE user_id = $1) AS sessions,
                      (SELECT COUNT(*) FROM api_tokens WHERE user_id = $1) AS tokens`,
              [member.id],
            );
            // The change and the reset leave the session they open themselves.
            assert.equal(Number(rows[0].sessions), name === 'disable' ? 0 : 1, label);
            assert.equal(Number(rows[0].tokens), 0, label);
          }
        }
      });

      it('revokes a token while the password changes, without a deadlock', async () => {
        const member = await join('revoker@example.org', 'viewer', OLD);
        await makeToken(member.cookie);
        const { rows } = await (
          await lib.app.appDb()
        ).query('SELECT id::text FROM api_tokens WHERE user_id = $1', [
          member.id,
        ]);
        const id = rows[0].id as string;
        // The revocation holds the token and waits to write its audit entry;
        // the change then holds the account and waits for the token.
        const [revoked, changed] = await during(
          () =>
            routes.token.DELETE(
              request('DELETE', `/api/v1/auth/tokens/${id}`, {
                cookie: member.cookie,
              }),
              context({ id }),
            ),
          () => change({ cookie: member.cookie }),
        );
        assert.equal(revoked.status, 200);
        assert.equal(changed.status, 200);
      });

      it('lets no login slip past a new environment password', async () => {
        const session = await import('../lib/auth/session');
        const db = await lib.app.appDb();
        const holder = await db.connect();
        const before = process.env.CAIRN_EDITOR_PASSWORD_HASH;
        try {
          await holder.query('BEGIN');
          const { rows } = await holder.query(
            'SELECT id, password_hash FROM users WHERE managed_by_env',
          );
          await session.openSession(
            rows[0].id,
            request('POST', '/api/v1/auth/login'),
            'unknown',
            holder,
            rows[0].password_hash,
          );
          process.env.CAIRN_EDITOR_PASSWORD_HASH =
            await lib.password.hashPassword(NEW);
          const sync = session.syncEnvUsers();
          for (let n = 0; ; n += 1) {
            assert.ok(n < 500, 'the sync never waited');
            const waiting = await db.query(
              `SELECT 1 FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'`,
            );
            if (waiting.rowCount) break;
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          await holder.query('COMMIT');
          await sync;
          const left = await db.query(
            'SELECT 1 FROM sessions WHERE user_id = $1',
            [rows[0].id],
          );
          assert.equal(left.rowCount, 0);
        } finally {
          await holder.query('ROLLBACK');
          holder.release();
          process.env.CAIRN_EDITOR_PASSWORD_HASH = before;
          await session.syncEnvUsers();
          admin = cookieFrom(await signIn(undefined, ENV_PASSWORD));
        }
      });

      it('refuses the environment account, and says where its password is', async () => {
        const source = await json(
          await routes.own.GET(
            request('GET', '/api/v1/auth/password', { cookie: admin }),
            undefined,
          ),
        );
        assert.deepEqual(source, {
          managedByEnv: true,
          variable: 'CAIRN_EDITOR_PASSWORD_HASH',
        });
        const refused = await change({ cookie: admin }, ENV_PASSWORD);
        assert.equal(refused.status, 409);
        assert.match((await json(refused)).error, /environment/);
        assert.equal((await signIn(undefined, ENV_PASSWORD)).status, 200);
      });

      it('refuses a disabled account', async () => {
        const member = await join('gone@example.org', 'viewer', OLD);
        await patch(member.id, { disabled: true });
        assert.equal((await change({ cookie: member.cookie })).status, 401);
      });

      /**
       * Runs a change while another transaction holds the account, which
       * therefore changes between the password check and the write.
       */
      const meanwhile = async (
        member: { cookie: string; id: string },
        statement: string,
      ) => {
        const holder = await (await lib.app.appDb()).connect();
        try {
          await holder.query('BEGIN');
          await holder.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [
            member.id,
          ]);
          const pending = change({ cookie: member.cookie });
          for (let n = 0; ; n += 1) {
            assert.ok(n < 500, 'the change never waited for the account');
            // Not through the holder: its transaction would keep one snapshot.
            const { rows } = await (
              await lib.app.appDb()
            ).query(
              `SELECT 1 FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'`,
            );
            if (rows.length) break;
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          await holder.query(statement, [member.id]);
          await holder.query('COMMIT');
          return await pending;
        } finally {
          // A no-op after COMMIT; frees the lock if an assertion failed.
          await holder.query('ROLLBACK');
          holder.release();
        }
      };

      it('changes nothing when the account changes under it', async () => {
        const cases = {
          disabled: 'UPDATE users SET disabled_at = now() WHERE id = $1',
          reset: "UPDATE users SET password_hash = 'other' WHERE id = $1",
          signedout: 'DELETE FROM sessions WHERE user_id = $1',
        };
        for (const [name, statement] of Object.entries(cases)) {
          const member = await join(`race-${name}@example.org`, 'viewer', OLD);
          const response = await meanwhile(member, statement);
          assert.equal(response.status, 409, name);
          assert.equal(response.headers.get('set-cookie'), null, name);
          const { rows } = await (
            await lib.app.appDb()
          ).query(
            `SELECT 1 FROM audit_log
              WHERE action = 'account.password_change' AND actor_id = $1`,
            [member.id],
          );
          assert.equal(rows.length, 0, name);
        }
      });
    });

    it('records who changed what', async () => {
      const { entries } = await json(
        await routes.audit.GET(
          request('GET', '/api/v1/admin/audit', { cookie: admin }),
          undefined,
        ),
      );
      const actions = new Set(entries.map((entry: Json) => entry.action));
      for (const action of [
        'account.invite',
        'account.invite_link',
        'account.accept',
        'account.role',
        'account.disable',
        'account.enable',
        'account.reset_link',
        'account.password_reset',
      ]) {
        assert.ok(actions.has(action), action);
      }
      const role = entries.find(
        (entry: Json) => entry.action === 'account.role',
      );
      assert.equal(role.actor, 'super-admin');
      assert.deepEqual(Object.keys(role.detail).sort(), ['from', 'to']);
      const links = JSON.stringify(entries);
      assert.ok(!links.includes('token='), 'no link is written to the log');
    });

    it('names the environment-managed account super-admin', async () => {
      const db = await lib.app.appDb();
      const { rows } = await db.query(
        `SELECT username, display_name, role FROM users WHERE managed_by_env`,
      );
      assert.deepEqual(rows, [
        { username: 'super-admin', display_name: 'Super admin', role: 'admin' },
      ]);
    });

    it('gives an invited address that begins like it the next free name', async () => {
      const [result] = (
        await json(
          await invite([{ email: 'super-admin@example.org', role: 'viewer' }]),
        )
      ).results;
      assert.equal(result.ok, true);
      const db = await lib.app.appDb();
      const { rows } = await db.query(
        `SELECT username FROM users WHERE email = 'super-admin@example.org'`,
      );
      assert.equal(rows[0].username, 'super-admin-2');
    });

    it('reads the new password variable first and still accepts the old one', async () => {
      const session = await import('../lib/auth/session');
      const old = process.env.CAIRN_EDITOR_PASSWORD_HASH;
      const other = 'another long password for the new variable';
      try {
        assert.equal(session.hashVariable(), 'CAIRN_EDITOR_PASSWORD_HASH');
        process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH =
          await lib.password.hashPassword(other);
        assert.equal(session.hashVariable(), 'CAIRN_SUPER_ADMIN_PASSWORD_HASH');
        await session.syncEnvUsers();
        assert.equal((await signIn(undefined, other)).status, 200);
        assert.equal((await signIn(undefined, ENV_PASSWORD)).status, 401);
      } finally {
        delete process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH;
        process.env.CAIRN_EDITOR_PASSWORD_HASH = old;
        await session.syncEnvUsers();
      }
      assert.equal(session.hashVariable(), 'CAIRN_EDITOR_PASSWORD_HASH');
      assert.equal((await signIn(undefined, ENV_PASSWORD)).status, 200);
    });

    it('does not fall back to the old variable when the new one is blank', async () => {
      const session = await import('../lib/auth/session');
      try {
        process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH = '';
        assert.equal(session.hashVariable(), 'CAIRN_SUPER_ADMIN_PASSWORD_HASH');
        await session.syncEnvUsers();
        assert.equal(
          (await signIn(undefined, ENV_PASSWORD)).status,
          401,
          'a blank new variable disables the account; the old one does not bring it back',
        );
      } finally {
        delete process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH;
        await session.syncEnvUsers();
      }
      assert.equal((await signIn(undefined, ENV_PASSWORD)).status, 200);
    });

    it('disables a leftover environment-managed row, as a replica on the old image creates', async () => {
      const session = await import('../lib/auth/session');
      const db = await lib.app.appDb();
      const hash = process.env.CAIRN_EDITOR_PASSWORD_HASH;
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO users (username, display_name, password_hash, role, managed_by_env)
         VALUES ('editor', 'Editor', $1, 'admin', TRUE) RETURNING id`,
        [hash],
      );
      assert.equal((await signIn('editor', ENV_PASSWORD)).status, 200);
      await session.syncEnvUsers();
      const stray = await db.query(
        `SELECT password_hash, disabled_at IS NOT NULL AS disabled FROM users WHERE id = $1`,
        [rows[0].id],
      );
      assert.deepEqual(stray.rows, [{ password_hash: null, disabled: true }]);
      const sessions = await db.query(
        `SELECT 1 FROM sessions WHERE user_id = $1`,
        [rows[0].id],
      );
      assert.equal(sessions.rowCount, 0);
      assert.equal((await signIn('editor', ENV_PASSWORD)).status, 401);
      assert.equal((await signIn(undefined, ENV_PASSWORD)).status, 200);
      await db.query(`DELETE FROM users WHERE id = $1`, [rows[0].id]);
    });

    it('migrates an account still called editor, moving a holder of the name aside', async () => {
      const db = await lib.app.appDb();
      const { rows } = await db.query<{ id: string }>(
        `UPDATE users SET username = 'editor', display_name = 'Editor'
          WHERE managed_by_env AND username = 'super-admin' RETURNING id`,
      );
      const id = rows[0].id;
      const taken = await db.query<{ id: string }>(
        `INSERT INTO users (username, display_name, role) VALUES ('super-admin', 'Taken', 'viewer') RETURNING id`,
      );
      await db.query(
        `INSERT INTO audit_log (actor_id, actor, action) VALUES ($1, 'super-admin', 'test.taken')`,
        [taken.rows[0].id],
      );
      await db.query(
        `INSERT INTO audit_log (actor_id, actor, action) VALUES ($1, 'editor', 'test.before')`,
        [id],
      );
      const sql = await readFile(
        path.join(process.cwd(), 'db', 'migrations', '0014_super_admin_account.sql'),
        'utf8',
      );
      await db.query(sql);
      const named = await db.query(
        `SELECT username, display_name FROM users WHERE id = $1`,
        [id],
      );
      assert.deepEqual(named.rows, [
        { username: 'super-admin', display_name: 'Super admin' },
      ]);
      const moved = await db.query(
        `SELECT username FROM users WHERE display_name = 'Taken'`,
      );
      assert.match(moved.rows[0].username, /^super-admin-\d+$/);
      const entry = await db.query(
        `SELECT actor FROM audit_log WHERE action = 'test.before'`,
      );
      assert.equal(entry.rows[0].actor, 'super-admin');
      const movedEntry = await db.query(
        `SELECT actor FROM audit_log WHERE action = 'test.taken'`,
      );
      assert.equal(
        movedEntry.rows[0].actor,
        moved.rows[0].username,
        'the moved account keeps its own name in the log',
      );
      // Running it again changes nothing.
      await db.query(sql);
      assert.equal(
        (await signIn(undefined, ENV_PASSWORD)).status,
        200,
        'the renamed account still signs in',
      );
    });
  },
);
