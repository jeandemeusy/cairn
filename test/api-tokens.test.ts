/**
 * Read-only API tokens end to end, through the route handlers, against real
 * PostgreSQL. Skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
const EDITOR_PASSWORD = 'an editor edits, a viewer reads';

type Json = Record<string, any>; // oxlint-disable-line typescript/no-explicit-any -- test responses

describe(
  'api tokens',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      password: typeof import('../lib/auth/password');
    };
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      session: typeof import('../app/api/v1/auth/session/route');
      tokens: typeof import('../app/api/v1/auth/tokens/route');
      token: typeof import('../app/api/v1/auth/tokens/[id]/route');
      users: typeof import('../app/api/v1/admin/users/route');
      user: typeof import('../app/api/v1/admin/users/[id]/route');
      link: typeof import('../app/api/v1/admin/users/[id]/link/route');
      accept: typeof import('../app/api/v1/auth/accept/route');
      data: typeof import('../app/api/v1/dashboards/[slug]/data/route');
      session2: typeof import('../lib/auth/session');
      queries: typeof import('../app/api/v1/queries/route');
      query: typeof import('../app/api/v1/queries/[slug]/route');
      run: typeof import('../app/api/v1/queries/[slug]/run/route');
      adhoc: typeof import('../app/api/v1/run/route');
      dashboards: typeof import('../app/api/v1/dashboards/route');
      dashboard: typeof import('../app/api/v1/dashboards/[slug]/route');
      runs: typeof import('../app/api/v1/runs/route');
    };
    const cookies: Record<string, string> = {};
    const ids: Record<string, string> = {};
    let ip = 0;
    const next = () => `198.51.100.${(ip += 1)}`;

    const json = async (response: Response): Promise<Json> =>
      (await response.json()) as Json;

    const sql = async (text: string, values: unknown[] = []) =>
      (await (await lib.app.appDb()).query(text, values)).rows;

    const signIn = async (username: string | undefined, password: string) => {
      const response = await routes.login.POST(
        request('POST', '/api/v1/auth/login', {
          ip: next(),
          body: username ? { username, password } : { password },
        }),
        undefined,
      );
      assert.equal(response.status, 200);
      return cookieFrom(response);
    };

    /** Makes a token as `who` and returns its secret. */
    const issue = async (who: string, body: Json = {}) => {
      const response = await routes.tokens.POST(
        request('POST', '/api/v1/auth/tokens', { cookie: cookies[who], body }),
        undefined,
      );
      assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
      const made = await json(response);
      return { secret: made.secret as string, id: made.token.id as string, made };
    };

    const get = (path: string, init: { bearer?: string; cookie?: string }, handler: any, params?: Json) => // oxlint-disable-line typescript/no-explicit-any -- route handlers differ
      handler.GET(request('GET', path, init), params ? context(params) : undefined) as Promise<Response>;

    before(async () => {
      const databases = await createTestDatabases('cairn_tok');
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
        session: await import('../app/api/v1/auth/session/route'),
        tokens: await import('../app/api/v1/auth/tokens/route'),
        token: await import('../app/api/v1/auth/tokens/[id]/route'),
        users: await import('../app/api/v1/admin/users/route'),
        user: await import('../app/api/v1/admin/users/[id]/route'),
        link: await import('../app/api/v1/admin/users/[id]/link/route'),
        accept: await import('../app/api/v1/auth/accept/route'),
        data: await import('../app/api/v1/dashboards/[slug]/data/route'),
        session2: await import('../lib/auth/session'),
        queries: await import('../app/api/v1/queries/route'),
        query: await import('../app/api/v1/queries/[slug]/route'),
        run: await import('../app/api/v1/queries/[slug]/run/route'),
        adhoc: await import('../app/api/v1/run/route'),
        dashboards: await import('../app/api/v1/dashboards/route'),
        dashboard: await import('../app/api/v1/dashboards/[slug]/route'),
        runs: await import('../app/api/v1/runs/route'),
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
      cookies.admin = await signIn(undefined, ADMIN_PASSWORD);
      cookies.viewer = await signIn('reader', VIEWER_PASSWORD);
      cookies.editor = await signIn('writer', EDITOR_PASSWORD);
      for (const row of await sql('SELECT id, username FROM users')) ids[row.username] = row.id;

      // A private query and a private dashboard: only a signed-in account sees them.
      const created = await routes.queries.POST(
        request('POST', '/api/v1/queries', {
          cookie: cookies.admin,
          body: { slug: 'secret', title: 'secret', sql: 'SELECT 1 AS one', visibility: 'private' },
        }),
        undefined,
      );
      assert.equal(created.status, 201);
      const board = await routes.dashboards.POST(
        request('POST', '/api/v1/dashboards', {
          cookie: cookies.admin,
          body: { slug: 'board', title: 'board', visibility: 'private' },
        }),
        undefined,
      );
      assert.equal(board.status, 201);
      const open = await routes.dashboards.POST(
        request('POST', '/api/v1/dashboards', {
          cookie: cookies.admin,
          body: { slug: 'open', title: 'open', visibility: 'public' },
        }),
        undefined,
      );
      assert.equal(open.status, 201);
    });

    after(async () => {
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    it('is made by any signed-in account, and listed for its owner only', async () => {
      const mine = await issue('viewer', { label: 'script' });
      assert.match(mine.secret, /^cairn_t_[A-Za-z0-9_-]{43}$/);
      assert.equal(mine.made.token.label, 'script');
      await issue('editor');
      await issue('admin');
      const listed = await json(
        await routes.tokens.GET(
          request('GET', '/api/v1/auth/tokens', { cookie: cookies.viewer }),
          undefined,
        ),
      );
      assert.equal(listed.tokens.length, 1, 'a viewer sees their own and no one else');
      assert.doesNotMatch(JSON.stringify(listed), new RegExp(mine.secret));
      const signedOut = await routes.tokens.POST(
        request('POST', '/api/v1/auth/tokens', { body: {} }),
        undefined,
      );
      assert.equal(signedOut.status, 401);
    });

    it('counts a viewer, a viewer session and a token against the read limit, per account', async () => {
      const limits = await import('../lib/api/rate-limit');
      process.env.CAIRN_READ_RATE_LIMIT = '3';
      limits.resetReadLimits();
      try {
        const viewerToken = (await issue('viewer')).secret;
        const editorToken = (await issue('editor')).secret;
        const read = (init: { bearer?: string; cookie?: string }) =>
          get('/api/v1/dashboards/open/data', init, routes.data, { slug: 'open' });
        for (let n = 0; n < 3; n += 1) {
          assert.equal((await read({ bearer: viewerToken })).status, 200);
        }
        assert.equal((await read({ bearer: viewerToken })).status, 429, 'a viewer token is limited');
        assert.equal((await read({ cookie: cookies.viewer })).status, 429, 'as is the same account by session');
        assert.equal((await read({ cookie: cookies.editor })).status, 200, 'an editor session is not limited');
        for (let n = 0; n < 3; n += 1) {
          assert.equal((await read({ bearer: editorToken })).status, 200);
        }
        assert.equal((await read({ bearer: editorToken })).status, 429, 'an editor token is limited');
      } finally {
        delete process.env.CAIRN_READ_RATE_LIMIT;
        limits.resetReadLimits();
      }
    });

    it('reads what its owner reads, private items included', async () => {
      const { secret } = await issue('viewer');
      for (const path of ['/api/v1/queries/secret', '/api/v1/dashboards/board']) {
        const handler = path.includes('queries') ? routes.query : routes.dashboard;
        const params = { slug: path.split('/').pop()! };
        assert.equal((await get(path, {}, handler, params)).status, 404, `${path} is not public`);
        assert.equal((await get(path, { bearer: secret }, handler, params)).status, 200, path);
      }
      const me = await json(await get('/api/v1/auth/session', { bearer: secret }, routes.session));
      assert.equal(me.user.username, 'reader');
      assert.equal(me.user.role, 'viewer');
    });

    it('reads no more than its owner: a viewer token cannot read what editors read', async () => {
      const viewer = await issue('viewer');
      const editor = await issue('editor');
      assert.equal((await get('/api/v1/runs', { bearer: viewer.secret }, routes.runs)).status, 403);
      assert.equal((await get('/api/v1/runs', { bearer: editor.secret }, routes.runs)).status, 200);
    });

    it('is refused on every method that is not a read, whoever owns it', async () => {
      for (const who of ['viewer', 'editor', 'admin']) {
        const { secret } = await issue(who);
        const attempts: Array<[string, Promise<Response>]> = [
          ['create a query', routes.queries.POST(request('POST', '/api/v1/queries', { bearer: secret, body: { slug: `by-${who}`, title: 'x', sql: 'SELECT 1', visibility: 'public' } }), undefined)],
          ['run SQL', routes.adhoc.POST(request('POST', '/api/v1/run', { bearer: secret, body: { sql: 'SELECT 1' } }), undefined)],
          ['store a run', routes.run.POST(request('POST', '/api/v1/queries/secret/run', { bearer: secret, body: { network: 'all' } }), context({ slug: 'secret' }))],
          ['edit a dashboard', routes.dashboard.PATCH(request('PATCH', '/api/v1/dashboards/board', { bearer: secret, body: { title: 'changed' } }), context({ slug: 'board' }))],
          ['archive a dashboard', routes.dashboard.DELETE(request('DELETE', '/api/v1/dashboards/board', { bearer: secret }), context({ slug: 'board' }))],
        ];
        for (const [what, response] of attempts) {
          const answered = await response;
          assert.equal(answered.status, 403, `${who} token must not ${what}`);
          assert.match((await json(answered)).error, /read-only/);
        }
      }
      assert.equal((await sql("SELECT 1 FROM queries WHERE slug LIKE 'by-%'")).length, 0);
      assert.equal((await sql("SELECT title FROM dashboards WHERE slug = 'board'"))[0].title, 'board');
      assert.equal((await sql("SELECT archived_at FROM dashboards WHERE slug = 'board'"))[0].archived_at, null);
    });

    it('cannot manage accounts or tokens, even for an administrator', async () => {
      const { secret, id } = await issue('admin');
      assert.equal((await get('/api/v1/admin/users', { bearer: secret }, routes.users)).status, 403);
      assert.equal((await get('/api/v1/auth/tokens', { bearer: secret }, routes.tokens)).status, 403);
      const made = await routes.tokens.POST(request('POST', '/api/v1/auth/tokens', { bearer: secret, body: {} }), undefined);
      assert.equal(made.status, 403, 'a token cannot make another');
      const revoked = await routes.token.DELETE(request('DELETE', `/api/v1/auth/tokens/${id}`, { bearer: secret }), context({ id }));
      assert.equal(revoked.status, 403);
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 200);
    });

    it('is the only credential in a request that carries one', async () => {
      // An administrator's cookie does not widen a viewer's token.
      const { secret } = await issue('viewer');
      const mixed = await get('/api/v1/runs', { bearer: secret, cookie: cookies.admin }, routes.runs);
      assert.equal(mixed.status, 403);
      // A wrong token is refused, not read as signed out and not rescued by the cookie.
      const wrong = await get('/api/v1/auth/session', { bearer: `cairn_t_${'A'.repeat(43)}`, cookie: cookies.admin }, routes.session);
      assert.equal(wrong.status, 401);
    });

    it('answers every wrong token the same way', async () => {
      const mine = await issue('viewer');
      await routes.token.DELETE(request('DELETE', `/api/v1/auth/tokens/${mine.id}`, { cookie: cookies.viewer }), context({ id: mine.id }));
      const expired = await issue('viewer', { expiresInDays: 1 });
      await sql("UPDATE api_tokens SET expires_at = now() - interval '1 second' WHERE id = $1", [expired.id]);
      const bodies = new Set<string>();
      for (const bearer of [
        mine.secret,
        expired.secret,
        `cairn_t_${'B'.repeat(43)}`,
        'cairn_t_short',
        `cairn_t_${'x'.repeat(5000)}`,
      ]) {
        const response = await get('/api/v1/auth/session', { bearer }, routes.session);
        assert.equal(response.status, 401);
        bodies.add(JSON.stringify(await json(response)));
      }
      assert.equal(bodies.size, 1, 'no token tells why it failed');
      // A bearer that does not claim to be a Cairn token is not read as one.
      for (const bearer of [`cairn_e_${'C'.repeat(43)}`, 'x'.repeat(5000), 'abc']) {
        const response = await get('/api/v1/auth/session', { bearer }, routes.session);
        assert.equal(response.status, 200, 'read as signed out');
        assert.equal((await json(response)).user, null);
      }
    });

    it('stops on the next request when revoked, and only its owner can revoke it', async () => {
      const mine = await issue('viewer');
      assert.equal((await get('/api/v1/auth/session', { bearer: mine.secret }, routes.session)).status, 200);
      const other = await routes.token.DELETE(request('DELETE', `/api/v1/auth/tokens/${mine.id}`, { cookie: cookies.editor }), context({ id: mine.id }));
      assert.equal(other.status, 404, 'someone else cannot revoke it');
      assert.equal((await get('/api/v1/auth/session', { bearer: mine.secret }, routes.session)).status, 200);
      const done = await routes.token.DELETE(request('DELETE', `/api/v1/auth/tokens/${mine.id}`, { cookie: cookies.viewer }), context({ id: mine.id }));
      assert.equal(done.status, 200);
      assert.equal((await get('/api/v1/auth/session', { bearer: mine.secret }, routes.session)).status, 401);
      const again = await routes.token.DELETE(request('DELETE', `/api/v1/auth/tokens/${mine.id}`, { cookie: cookies.viewer }), context({ id: mine.id }));
      assert.equal(again.status, 404);
      const notAnId = await routes.token.DELETE(request('DELETE', '/api/v1/auth/tokens/not-a-uuid', { cookie: cookies.viewer }), context({ id: 'not-a-uuid' }));
      assert.equal(notAnId.status, 404);
    });

    it('follows its account: disabled, re-enabled and changed role apply at once', async () => {
      const { secret } = await issue('editor');
      assert.equal((await get('/api/v1/runs', { bearer: secret }, routes.runs)).status, 200);
      const patch = (body: Json) =>
        routes.user.PATCH(request('PATCH', `/api/v1/admin/users/${ids.writer}`, { cookie: cookies.admin, body }), context({ id: ids.writer }));
      assert.equal((await patch({ role: 'viewer' })).status, 200);
      assert.equal((await get('/api/v1/runs', { bearer: secret }, routes.runs)).status, 403, 'demoted: reads as a viewer');
      assert.equal((await patch({ disabled: true })).status, 200);
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 401, 'disabled');
      assert.equal((await patch({ disabled: false, role: 'editor' })).status, 200);
      assert.equal((await get('/api/v1/runs', { bearer: secret }, routes.runs)).status, 401, 'what was made before stays ended');
      cookies.editor = await signIn('writer', EDITOR_PASSWORD); // disabling ended its sessions too
      const fresh = await issue('editor');
      assert.equal((await get('/api/v1/runs', { bearer: fresh.secret }, routes.runs)).status, 200, 'a new one works, as an editor');
    });

    it('keeps only a hash, and says who made and ended it in the audit log', async () => {
      const mine = await issue('viewer', { label: 'audited' });
      const [row] = await sql('SELECT token_hash, label FROM api_tokens WHERE id = $1', [mine.id]);
      assert.deepEqual(row.token_hash, createHash('sha256').update(mine.secret).digest());
      assert.equal(row.label, 'audited');
      const dump = await sql('SELECT row_to_json(t)::text AS text FROM api_tokens t WHERE id = $1', [mine.id]);
      assert.equal(dump[0].text.includes(mine.secret), false);
      await routes.token.DELETE(request('DELETE', `/api/v1/auth/tokens/${mine.id}`, { cookie: cookies.viewer }), context({ id: mine.id }));
      const log = await sql("SELECT action, target, actor, detail::text AS detail FROM audit_log WHERE action LIKE 'token.%' ORDER BY id DESC LIMIT 2");
      assert.deepEqual(log.map((entry) => entry.action), ['token.revoke', 'token.create']);
      assert.equal(log[1].actor, 'reader');
      assert.equal(log.some((entry) => entry.detail.includes(mine.secret)), false);
    });

    it('checks what it is asked to make, and limits how many an account holds', async () => {
      const make = (body: unknown) =>
        routes.tokens.POST(request('POST', '/api/v1/auth/tokens', { cookie: cookies.admin, body }), undefined);
      for (const bad of [{ label: 3 }, { label: 'x'.repeat(121) }, { expiresInDays: 0 }, { expiresInDays: 1.5 }, { expiresInDays: 99999 }, { expiresInDays: '30' }]) {
        assert.equal((await make(bad)).status, 400, JSON.stringify(bad));
      }
      assert.equal((await make({ label: 'ok', expiresInDays: 30 })).status, 201);
      await sql("UPDATE api_tokens SET revoked_at = now() WHERE user_id = $1", [ids['super-admin']]);
      for (let n = 0; n < 25; n += 1) assert.equal((await make({})).status, 201);
      const over = await make({});
      assert.equal(over.status, 400);
      assert.match((await json(over)).error, /25 active/);
    });

    it('never lets a shared cache keep an answer made for a signed-in reader', async () => {
      const { secret } = await issue('viewer');
      const ask = (init: { bearer?: string; cookie?: string }) =>
        get('/api/v1/dashboards/open/data', init, routes.data, { slug: 'open' });
      const anonymous = await ask({});
      assert.equal(anonymous.status, 200);
      assert.match(anonymous.headers.get('cache-control')!, /^public/);
      assert.match(anonymous.headers.get('vary')!, /authorization/i);
      for (const init of [{ bearer: secret }, { cookie: cookies.viewer }, { cookie: cookies.admin }]) {
        const answered = await ask(init);
        assert.equal(answered.status, 200);
        assert.equal(answered.headers.get('cache-control'), 'private, no-store', JSON.stringify(init).slice(0, 20));
        assert.match(answered.headers.get('vary')!, /authorization/i);
      }
      const priv = await get('/api/v1/dashboards/board/data', { bearer: secret }, routes.data, { slug: 'board' });
      assert.equal(priv.headers.get('cache-control'), 'no-store');
    });

    it('is not taken for a bearer that is not its own', async () => {
      // A proxy in front may send its own Authorization; the session still counts.
      const jwt = 'eyJhbGciOiJIUzI1NiJ9.e30.signature';
      const ok = await get('/api/v1/auth/session', { bearer: jwt, cookie: cookies.admin }, routes.session);
      assert.equal(ok.status, 200);
      assert.equal((await json(ok)).user.role, 'admin');
      const post = await routes.queries.POST(
        request('POST', '/api/v1/queries', { bearer: jwt, cookie: cookies.admin, body: { slug: 'with-proxy-bearer', title: 'x', sql: 'SELECT 1', visibility: 'private' } }),
        undefined,
      );
      assert.equal(post.status, 201, 'a foreign bearer does not make a session read-only');
    });

    it('is ended by disabling the account, and stays ended when it is enabled again', async () => {
      const { secret } = await issue('editor');
      const patch = (body: Json) =>
        routes.user.PATCH(request('PATCH', `/api/v1/admin/users/${ids.writer}`, { cookie: cookies.admin, body }), context({ id: ids.writer }));
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 200);
      assert.equal((await patch({ disabled: true })).status, 200);
      assert.equal((await patch({ disabled: false })).status, 200);
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 401);
      const [held] = await sql('SELECT COUNT(*)::int AS n FROM api_tokens WHERE user_id = $1 AND revoked_at IS NULL', [ids.writer]);
      assert.equal(held.n, 0, 'every token the account held');
      // It can make new ones afterwards.
      cookies.editor = await signIn('writer', EDITOR_PASSWORD);
      const again = await issue('editor');
      assert.equal((await get('/api/v1/auth/session', { bearer: again.secret }, routes.session)).status, 200);
    });

    it('is ended by a new password, which is how a stolen account is taken back', async () => {
      const { secret } = await issue('viewer');
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 200);
      const issued = await routes.link.POST(
        request('POST', `/api/v1/admin/users/${ids.reader}/link`, { cookie: cookies.admin }),
        context({ id: ids.reader }),
      );
      assert.equal(issued.status, 201);
      const { link } = await json(issued);
      const accepted = await routes.accept.POST(
        request('POST', '/api/v1/auth/accept', { ip: next(), body: { token: new URL(link.path, 'https://cairn.test').searchParams.get('token'), password: 'a brand new password' } }),
        undefined,
      );
      assert.equal(accepted.status, 200);
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 401);
    });

    it('is ended when the environment changes the super admin password', async () => {
      await sql('UPDATE api_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [ids['super-admin']]); // the limit test filled the account
      const { secret } = await issue('admin');
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 200);
      // Same hash again, as on every restart: nothing ends.
      await routes.session2.syncEnvUsers();
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 200);
      process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH = await lib.password.hashPassword('a rotated super admin password');
      await routes.session2.syncEnvUsers();
      assert.equal((await get('/api/v1/auth/session', { bearer: secret }, routes.session)).status, 401);
    });
  },
);
