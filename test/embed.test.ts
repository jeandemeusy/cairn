/**
 * Embed tokens end to end, through the route handlers and the embed view,
 * against real PostgreSQL. Skipped without TEST_ADMIN_DATABASE_URL.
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

const PASSWORD = 'correct horse battery staple';

type Json = Record<string, any>; // oxlint-disable-line typescript/no-explicit-any -- test responses

describe(
  'embed tokens',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let admin = '';
    let viewer = '';
    let ip = 0;
    const next = () => `198.51.100.${(ip += 1)}`;
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      view: typeof import('../lib/embed/view');
      tokens: typeof import('../lib/embed/tokens');
    };
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      accept: typeof import('../app/api/v1/auth/accept/route');
      users: typeof import('../app/api/v1/admin/users/route');
      queries: typeof import('../app/api/v1/queries/route');
      run: typeof import('../app/api/v1/queries/[slug]/run/route');
      queryVisualizations: typeof import('../app/api/v1/queries/[slug]/visualizations/route');
      dashboards: typeof import('../app/api/v1/dashboards/route');
      dashboard: typeof import('../app/api/v1/dashboards/[slug]/route');
      widgets: typeof import('../app/api/v1/dashboards/[slug]/widgets/route');
      data: typeof import('../app/api/v1/dashboards/[slug]/data/route');
      embeds: typeof import('../app/api/v1/dashboards/[slug]/embeds/route');
      embed: typeof import('../app/api/v1/dashboards/[slug]/embeds/[id]/route');
    };
    const charts: Record<string, string> = {};

    const json = async (response: Response): Promise<Json> =>
      (await response.json()) as Json;

    const sql = async (text: string, values: unknown[] = []) =>
      (await (await lib.app.appDb()).query(text, values)).rows;

    const save = async (query: string, title: string, type = 'number') => {
      const response = await routes.queryVisualizations.POST(
        request('POST', `/api/v1/queries/${query}/visualizations`, {
          cookie: admin,
          body: {
            title,
            type,
            config: { steps: [], encoding: { value: 'one' }, options: {} },
          },
        }),
        context({ slug: query }),
      );
      assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
      return (await json(response)).visualization.id as string;
    };

    const dashboard = async (slug: string, visibility: string, chartIds: string[]) => {
      const created = await routes.dashboards.POST(
        request('POST', '/api/v1/dashboards', {
          cookie: admin,
          body: { slug, title: slug, visibility },
        }),
        undefined,
      );
      assert.equal(created.status, 201);
      await layout(slug, chartIds);
    };

    const layout = async (slug: string, chartIds: string[]) => {
      const response = await routes.widgets.PUT(
        request('PUT', `/api/v1/dashboards/${slug}/widgets`, {
          cookie: admin,
          body: {
            widgets: chartIds.map((visualization) => ({
              kind: 'visualization',
              visualization,
              width: 6,
              height: 200,
            })),
          },
        }),
        context({ slug }),
      );
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    };

    const make = (slug: string, body: unknown, cookie = admin) =>
      routes.embeds.POST(
        request('POST', `/api/v1/dashboards/${slug}/embeds`, { cookie, body }),
        context({ slug }),
      );

    /** Makes a token and returns its secret as it would sit in a link. */
    const issue = async (slug: string, visualization: string, extra: Json = {}) => {
      const response = await make(slug, { visualization, ...extra });
      assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
      const body = await json(response);
      return {
        token: (body.path as string).replace('/embed/', ''),
        id: body.embed.id as string,
        body,
      };
    };

    const revoke = (slug: string, id: string, cookie = admin) =>
      routes.embed.DELETE(
        request('DELETE', `/api/v1/dashboards/${slug}/embeds/${id}`, { cookie }),
        context({ slug, id }),
      );

    before(async () => {
      const databases = await createTestDatabases('cairn_emb');
      const password = await import('../lib/auth/password');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      process.env.CAIRN_EDITOR_PASSWORD_HASH = await password.hashPassword(PASSWORD);
      lib = {
        app: await import('../lib/db/app'),
        runner: await import('../lib/query/runner'),
        view: await import('../lib/embed/view'),
        tokens: await import('../lib/embed/tokens'),
      };
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        accept: await import('../app/api/v1/auth/accept/route'),
        users: await import('../app/api/v1/admin/users/route'),
        queries: await import('../app/api/v1/queries/route'),
        run: await import('../app/api/v1/queries/[slug]/run/route'),
        queryVisualizations: await import('../app/api/v1/queries/[slug]/visualizations/route'),
        dashboards: await import('../app/api/v1/dashboards/route'),
        dashboard: await import('../app/api/v1/dashboards/[slug]/route'),
        widgets: await import('../app/api/v1/dashboards/[slug]/widgets/route'),
        data: await import('../app/api/v1/dashboards/[slug]/data/route'),
        embeds: await import('../app/api/v1/dashboards/[slug]/embeds/route'),
        embed: await import('../app/api/v1/dashboards/[slug]/embeds/[id]/route'),
      };
      admin = cookieFrom(
        await routes.login.POST(
          request('POST', '/api/v1/auth/login', { ip: next(), body: { password: PASSWORD } }),
          undefined,
        ),
      );

      // A viewer: signed in, but may only read.
      const invited = await json(
        await routes.users.POST(
          request('POST', '/api/v1/admin/users', {
            cookie: admin,
            body: { users: [{ email: 'viewer@example.org', role: 'viewer' }] },
          }),
          undefined,
        ),
      );
      const link = new URL(invited.results[0].link.path, 'https://cairn.test');
      viewer = cookieFrom(
        await routes.accept.POST(
          request('POST', '/api/v1/auth/accept', {
            ip: next(),
            body: { token: link.searchParams.get('token'), password: 'twelve chars ok' },
          }),
          undefined,
        ),
      );

      // Two private queries with a stored result each, a chart on each, and
      // two private dashboards: `board` shows both charts, `other` shows one.
      for (const slug of ['secret', 'plain']) {
        const created = await routes.queries.POST(
          request('POST', '/api/v1/queries', {
            cookie: admin,
            body: { slug, title: slug, visibility: 'private', sql: `SELECT 41 + 1 AS one, '${slug}' AS name` },
          }),
          undefined,
        );
        assert.equal(created.status, 201);
        const run = await routes.run.POST(
          request('POST', `/api/v1/queries/${slug}/run`, { cookie: admin, body: { network: 'all' } }),
          context({ slug }),
        );
        assert.equal(run.status, 200);
      }
      charts.secret = await save('secret', 'Secret figure');
      charts.plain = await save('plain', 'Plain figure');
      await dashboard('board', 'private', [charts.secret, charts.plain]);
      await dashboard('other', 'private', [charts.plain]);
    });

    after(async () => {
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    it('shows one chart of a private dashboard to whoever holds the link', async () => {
      const { token } = await issue('board', charts.secret);
      assert.match(token, /^cairn_e_[A-Za-z0-9_-]{43}$/);
      const view = await lib.view.embedView(token, {});
      assert.ok(view);
      assert.equal(view.title, 'Secret figure');
      assert.equal(view.payload.state, 'ok');
      assert.ok((view.payload as Json).data.rows[0].includes(42), 'the stored figure');
      // The dashboard is private and so is its query, and this still reads.
      const anonymous = await routes.data.GET(
        request('GET', '/api/v1/dashboards/board/data'),
        context({ slug: 'board' }),
      );
      assert.equal(anonymous.status, 404);
    });

    it('sends the tile its type and look, never its steps, SQL or the rest of the dashboard', async () => {
      const { token } = await issue('board', charts.secret);
      const view = await lib.view.embedView(token, {});
      const text = JSON.stringify(view);
      assert.deepEqual(Object.keys(view!.spec).sort(), ['encoding', 'options', 'type']);
      assert.doesNotMatch(text, /Plain figure/);
      assert.doesNotMatch(text, /SELECT 41/);
      assert.doesNotMatch(text, /"steps"/);
      assert.doesNotMatch(text, /plain/);
    });

    it('opens only the chart it was made for, on the dashboard it was made for', async () => {
      const { token } = await issue('board', charts.plain);
      assert.equal((await lib.view.embedView(token, {}))!.title, 'Plain figure');
      // `other` shows the same chart; the token still names `board`.
      const resolved = await lib.tokens.resolveEmbedToken(token);
      assert.equal(resolved!.dashboard, 'board');
      // A token cannot be made for a chart a dashboard does not show.
      const wrong = await make('other', { visualization: charts.secret });
      assert.equal(wrong.status, 404);
      const unknown = await make('nope', { visualization: charts.secret });
      assert.equal(unknown.status, 404);
    });

    it('is no credential for the API', async () => {
      const { token } = await issue('board', charts.secret);
      const ways: Record<string, string>[] = [
        { authorization: `Bearer ${token}` },
        { 'x-embed-token': token },
        { cookie: `cairn_session=${token}` },
      ];
      for (const way of ways) {
        const asked = new Request('https://cairn.test/api/v1/dashboards/board/data', {
          headers: { host: 'cairn.test', ...way },
        });
        assert.equal((await routes.data.GET(asked, context({ slug: 'board' }))).status, 404);
      }
      const listed = await routes.embeds.GET(
        new Request(`https://cairn.test/api/v1/dashboards/board/embeds?token=${token}`, {
          headers: { host: 'cairn.test', authorization: `Bearer ${token}` },
        }),
        context({ slug: 'board' }),
      );
      assert.equal(listed.status, 401);
    });

    it('stops at once when revoked', async () => {
      const { token, id } = await issue('board', charts.secret);
      assert.ok(await lib.view.embedView(token, {}));
      const response = await revoke('board', id);
      assert.equal(response.status, 200);
      assert.equal(await lib.view.embedView(token, {}), null, 'the very next request');
      // Revoking again, or an id from another dashboard, is not found.
      assert.equal((await revoke('board', id)).status, 404);
      const mine = await issue('board', charts.plain);
      assert.equal((await revoke('other', mine.id)).status, 404);
      assert.ok(await lib.view.embedView(mine.token, {}), 'a wrong dashboard revokes nothing');
    });

    it('stops when it expires', async () => {
      const { token, id, body } = await issue('board', charts.secret, { expiresInDays: 30 });
      assert.ok(body.embed.expiresAt);
      assert.ok(await lib.view.embedView(token, {}));
      await sql("UPDATE embed_tokens SET expires_at = now() - interval '1 second' WHERE id = $1", [id]);
      assert.equal(await lib.view.embedView(token, {}), null);
    });

    it('stops when its chart leaves the dashboard, or the dashboard is archived', async () => {
      await dashboard('temp', 'private', [charts.secret, charts.plain]);
      const { token } = await issue('temp', charts.secret);
      assert.ok(await lib.view.embedView(token, {}));
      await layout('temp', [charts.plain]);
      assert.equal(await lib.view.embedView(token, {}), null, 'chart removed');
      await layout('temp', [charts.plain, charts.secret]);
      assert.ok(await lib.view.embedView(token, {}), 'the widget ids changed; the token did not');
      const archived = await routes.dashboard.DELETE(
        request('DELETE', '/api/v1/dashboards/temp', { cookie: admin }),
        context({ slug: 'temp' }),
      );
      assert.equal(archived.status, 200);
      assert.equal(await lib.view.embedView(token, {}), null, 'dashboard archived');
    });

    it('answers every wrong link the same way', async () => {
      assert.equal(await lib.view.embedView('', {}), null);
      assert.equal(await lib.view.embedView('cairn_e_short', {}), null);
      assert.equal(await lib.view.embedView(`cairn_e_${'A'.repeat(43)}`, {}), null);
      assert.equal(await lib.view.embedView("'; DROP TABLE embed_tokens; --", {}), null);
      assert.equal(await lib.view.embedView('x'.repeat(10_000), {}), null);
    });

    it('keeps the secret nowhere', async () => {
      const { token, id, body } = await issue('board', charts.secret, { label: 'Wiki page' });
      const [row] = await sql('SELECT token_hash, label FROM embed_tokens WHERE id = $1', [id]);
      assert.deepEqual(row.token_hash, createHash('sha256').update(token).digest());
      assert.equal(row.label, 'Wiki page');
      const listed = await json(
        await routes.embeds.GET(
          request('GET', '/api/v1/dashboards/board/embeds', { cookie: admin }),
          context({ slug: 'board' }),
        ),
      );
      assert.ok(listed.embeds.some((entry: Json) => entry.id === id));
      assert.doesNotMatch(JSON.stringify(listed), new RegExp(token));
      assert.equal(JSON.stringify(body.embed).includes(token), false);
      const dump = await sql("SELECT row_to_json(t)::text AS text FROM embed_tokens t WHERE id = $1", [id]);
      assert.equal(dump[0].text.includes(token), false);
    });

    it('is for editors, and says so in the audit log', async () => {
      const body = { visualization: charts.secret };
      const anonymous = await routes.embeds.POST(
        request('POST', '/api/v1/dashboards/board/embeds', { body }),
        context({ slug: 'board' }),
      );
      assert.equal(anonymous.status, 401);
      assert.equal((await make('board', body, viewer)).status, 403);
      assert.equal(
        (
          await routes.embeds.GET(
            request('GET', '/api/v1/dashboards/board/embeds', { cookie: viewer }),
            context({ slug: 'board' }),
          )
        ).status,
        403,
      );
      const crossSite = await routes.embeds.POST(
        request('POST', '/api/v1/dashboards/board/embeds', {
          cookie: admin,
          body,
          origin: 'https://evil.example',
        }),
        context({ slug: 'board' }),
      );
      assert.equal(crossSite.status, 403);
      const mine = await issue('board', charts.secret);
      assert.equal((await revoke('board', mine.id, viewer)).status, 403);
      assert.ok(await lib.view.embedView(mine.token, {}), 'a viewer revokes nothing');
      await revoke('board', mine.id);
      const log = await sql(
        "SELECT action, target, actor FROM audit_log WHERE action LIKE 'embed.%' ORDER BY id DESC LIMIT 2",
      );
      assert.deepEqual(log.map((entry) => entry.action), ['embed.revoke', 'embed.create']);
      assert.equal(log[0].target, 'board');
    });

    it('checks what it is asked to make', async () => {
      for (const bad of [
        {},
        { visualization: 7 },
        { visualization: charts.secret, label: 'x'.repeat(121) },
        { visualization: charts.secret, label: 3 },
        { visualization: charts.secret, expiresInDays: 0 },
        { visualization: charts.secret, expiresInDays: 1.5 },
        { visualization: charts.secret, expiresInDays: 99999 },
        { visualization: charts.secret, expiresInDays: '30' },
      ]) {
        assert.equal((await make('board', bad)).status, 400, JSON.stringify(bad));
      }
      assert.equal((await make('board', { visualization: 'not-a-uuid' })).status, 404);
    });

    describe('filters fixed in the link', () => {
      const widgetsOf = async (slug: string, chart: string) => {
        const response = await routes.widgets.PUT(
          request('PUT', `/api/v1/dashboards/${slug}/widgets`, {
            cookie: admin,
            body: {
              widgets: [
                {
                  kind: 'visualization',
                  visualization: chart,
                  width: 6,
                  height: 200,
                  options: { requires: 'who' },
                },
              ],
            },
          }),
          context({ slug }),
        );
        assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      };

      before(async () => {
        await dashboard('needy', 'private', [charts.plain]);
        const patched = await routes.dashboard.PATCH(
          request('PATCH', '/api/v1/dashboards/needy', {
            cookie: admin,
            body: { variables: [{ name: 'who', type: 'text', label: 'Who' }] },
          }),
          context({ slug: 'needy' }),
        );
        assert.equal(patched.status, 200, JSON.stringify(await patched.clone().json()));
        await widgetsOf('needy', charts.plain);
      });

      it('shows a chart that needs a filter only once the link carries it', async () => {
        const bare = await issue('needy', charts.plain);
        const empty = await lib.view.embedView(bare.token, {});
        assert.equal(empty!.payload.state, 'error');
        assert.match((empty!.payload as Json).error.message, /needs a filter/);

        const pinned = await issue('needy', charts.plain, { filters: { who: '0xabc' } });
        assert.deepEqual(pinned.body.embed.filters, { who: '0xabc' });
        const view = await lib.view.embedView(pinned.token, {});
        assert.equal(view!.payload.state, 'ok');
      });

      it('keeps the filters it was made with, whatever the caller passes', async () => {
        const pinned = await issue('needy', charts.plain, { filters: { who: 'fixed' } });
        const resolved = await lib.tokens.resolveEmbedToken(pinned.token);
        assert.deepEqual(resolved!.filters, { who: 'fixed' });
        const view = await lib.view.embedView(pinned.token, { who: 'someone else' });
        assert.equal(view!.payload.state, 'ok');
      });

      it('is listed with its filters', async () => {
        const { body } = await issue('needy', charts.plain, { filters: { who: 'listed' } });
        const listed = await json(
          await routes.embeds.GET(
            request('GET', '/api/v1/dashboards/needy/embeds', { cookie: admin }),
            context({ slug: 'needy' }),
          ),
        );
        const mine = listed.embeds.find((entry: Json) => entry.id === body.embed.id);
        assert.deepEqual(mine.filters, { who: 'listed' });
      });

      it('refuses a pinned range the dashboard would not accept', async () => {
        await dashboard('ranged', 'private', [charts.plain]);
        const patched = await routes.dashboard.PATCH(
          request('PATCH', '/api/v1/dashboards/ranged', {
            cookie: admin,
            body: {
              variables: [
                {
                  name: 'range',
                  type: 'range',
                  label: 'Range',
                  options: ['7d', 'all'],
                  default: '7d',
                },
              ],
            },
          }),
          context({ slug: 'ranged' }),
        );
        assert.equal(patched.status, 200, JSON.stringify(await patched.clone().json()));
        for (const bad of ['2026-02-30..2026-03-01', '2026-03-05..2026-03-01', '2999-01-01..']) {
          const made = await make('ranged', {
            visualization: charts.plain,
            filters: { range: bad },
          });
          assert.equal(made.status, 400, bad);
        }
        const ok = await make('ranged', {
          visualization: charts.plain,
          filters: { range: '2026-01-01..2026-01-31' },
        });
        assert.equal(ok.status, 201);
      });

      it('refuses a pinned select value outside its options', async () => {
        await dashboard('picked', 'private', [charts.plain]);
        const patched = await routes.dashboard.PATCH(
          request('PATCH', '/api/v1/dashboards/picked', {
            cookie: admin,
            body: {
              variables: [
                {
                  name: 'tier',
                  type: 'select',
                  label: 'Tier',
                  options: ['a', 'b'],
                  default: 'a',
                },
              ],
            },
          }),
          context({ slug: 'picked' }),
        );
        assert.equal(patched.status, 200, JSON.stringify(await patched.clone().json()));
        const bad = await make('picked', {
          visualization: charts.plain,
          filters: { tier: 'c' },
        });
        assert.equal(bad.status, 400);
        const ok = await make('picked', {
          visualization: charts.plain,
          filters: { tier: 'b' },
        });
        assert.equal(ok.status, 201);
      });

      it('checks the filters it is given', async () => {
        for (const bad of [
          { who: 3 },
          { who: 'x'.repeat(501) },
          { nope: 'x' },
          ['who'],
          'who',
        ]) {
          assert.equal(
            (await make('needy', { visualization: charts.plain, filters: bad })).status,
            400,
            JSON.stringify(bad),
          );
        }
        // An empty value is no filter.
        const empty = await issue('needy', charts.plain, { filters: { who: '' } });
        assert.deepEqual(empty.body.embed.filters, {});
      });
    });

    it('takes dashboard filters from the link, and only the ones it has', async () => {
      const { token } = await issue('board', charts.secret);
      const filtered = await lib.view.embedView(token, { range: '7d', nonsense: 'x' });
      assert.ok(filtered);
      assert.equal(filtered.payload.state, 'ok');
    });
  },
);
