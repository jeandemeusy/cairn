/**
 * The MCP server over HTTP (POST /mcp), through the route handler, against real
 * PostgreSQL. Skipped without TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { builtinFragment } from '../lib/query/builtin';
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

type Options = {
  bearer?: string;
  authorization?: string;
  cookie?: string;
  ip?: string;
  headers?: Record<string, string>;
  method?: string;
  type?: string | null;
  raw?: string;
};

describe(
  'mcp over http',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      password: typeof import('../lib/auth/password');
      limits: typeof import('../lib/api/rate-limit');
    };
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      tokens: typeof import('../app/api/v1/auth/tokens/route');
      token: typeof import('../app/api/v1/auth/tokens/[id]/route');
      queries: typeof import('../app/api/v1/queries/route');
      run: typeof import('../app/api/v1/queries/[slug]/run/route');
      visualizations: typeof import('../app/api/v1/queries/[slug]/visualizations/route');
      dashboards: typeof import('../app/api/v1/dashboards/route');
      widgets: typeof import('../app/api/v1/dashboards/[slug]/widgets/route');
      mcp: typeof import('../app/mcp/route');
    };
    const cookies: Record<string, string> = {};
    const charts: Record<string, string> = {};
    // Every secret this suite handles: none may come back in any answer.
    const secrets = new Set<string>();
    let ip = 0;
    const next = () => `198.51.100.${(ip += 1)}`;
    let rpcId = 0;

    const sql = async (text: string, values: unknown[] = []) =>
      (await (await lib.app.appDb()).query(text, values)).rows;

    /** Sends one raw request to the endpoint and checks no secret leaks back. */
    const send = async (body: unknown, options: Options = {}) => {
      const headers = new Headers({
        host: 'cairn.test',
        'x-forwarded-for': options.ip ?? next(),
      });
      if (options.type !== null) headers.set('content-type', options.type ?? 'application/json');
      if (options.bearer) headers.set('authorization', `Bearer ${options.bearer}`);
      if (options.authorization) headers.set('authorization', options.authorization);
      if (options.cookie) headers.set('cookie', options.cookie);
      for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
      const method = options.method ?? 'POST';
      const init: RequestInit = { method, headers };
      if (method !== 'GET' && method !== 'HEAD') {
        init.body = options.raw ?? JSON.stringify(body);
      }
      const handler = routes.mcp[method as 'POST' | 'GET'] as (request: Request) => Promise<Response>;
      const response = await handler(new Request('https://cairn.test/mcp', init));
      const text = await response.clone().text();
      const seen = `${text}\n${[...response.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}`;
      for (const secret of [...secrets, options.bearer ?? '']) {
        if (secret) assert.equal(seen.includes(secret), false, 'a token came back in an answer');
      }
      return { response, text };
    };

    const rpc = async (method: string, params: Json | undefined, options: Options = {}) => {
      const { response, text } = await send(
        { jsonrpc: '2.0', id: (rpcId += 1), method, ...(params ? { params } : {}) },
        options,
      );
      return { status: response.status, response, body: text ? (JSON.parse(text) as Json) : null };
    };

    /** A tool call: its parsed value, or the error text. */
    const call = async (name: string, args: Json = {}, options: Options = {}) => {
      const { status, body } = await rpc('tools/call', { name, arguments: args }, options);
      assert.equal(status, 200, JSON.stringify(body));
      const result = body!.result as Json;
      const text = result.content[0].text as string;
      return { isError: result.isError as boolean, text, value: result.isError ? null : (JSON.parse(text) as Json) };
    };

    const issue = async (who: string, body: Json = {}) => {
      const response = await routes.tokens.POST(
        request('POST', '/api/v1/auth/tokens', { cookie: cookies[who], body }),
        undefined,
      );
      assert.equal(response.status, 201);
      const made = (await response.json()) as Json;
      secrets.add(made.secret);
      return { secret: made.secret as string, id: made.token.id as string };
    };

    before(async () => {
      const databases = await createTestDatabases('cairn_mcp');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      lib = {
        app: await import('../lib/db/app'),
        runner: await import('../lib/query/runner'),
        password: await import('../lib/auth/password'),
        limits: await import('../lib/api/rate-limit'),
      };
      process.env.CAIRN_SUPER_ADMIN_PASSWORD_HASH = await lib.password.hashPassword(ADMIN_PASSWORD);
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        tokens: await import('../app/api/v1/auth/tokens/route'),
        token: await import('../app/api/v1/auth/tokens/[id]/route'),
        queries: await import('../app/api/v1/queries/route'),
        run: await import('../app/api/v1/queries/[slug]/run/route'),
        visualizations: await import('../app/api/v1/queries/[slug]/visualizations/route'),
        dashboards: await import('../app/api/v1/dashboards/route'),
        widgets: await import('../app/api/v1/dashboards/[slug]/widgets/route'),
        mcp: await import('../app/mcp/route'),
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
        assert.equal(response.status, response.status === 200 ? 200 : 201, JSON.stringify(await response.clone().json()));
        return (await response.json()) as Json;
      };
      for (const [slug, visibility] of [['open', 'public'], ['hush', 'private']]) {
        await post(routes.queries, '/api/v1/queries', {
          slug,
          title: `Title of ${slug}`,
          sql: `SELECT 1 AS ${slug === 'open' ? 'one' : 'two'}`,
          visibility,
        });
        const made = await post(
          routes.visualizations,
          `/api/v1/queries/${slug}/visualizations`,
          { title: `Chart on ${slug}`, type: 'table', config: { steps: [], encoding: {} } },
          { slug },
        );
        charts[slug] = made.visualization.id;
        await post(routes.run, `/api/v1/queries/${slug}/run`, { network: 'jura' }, { slug });
      }
      // Reads a data table: the lineage shows tables to editors only.
      await post(routes.queries, '/api/v1/queries', {
        slug: 'tabled',
        title: 'Title of tabled',
        sql: 'SELECT count(*) AS n FROM channel_state',
        visibility: 'public',
      });
      for (const [slug, visibility] of [['board', 'public'], ['closed', 'private']]) {
        await post(routes.dashboards, '/api/v1/dashboards', { slug, title: slug, visibility });
        const response = await routes.widgets.PUT(
          request('PUT', `/api/v1/dashboards/${slug}/widgets`, {
            cookie: cookies.admin,
            body: {
              widgets: ['open', 'hush'].map((query) => ({
                kind: 'visualization',
                visualization: charts[query],
                width: 6,
                height: 200,
              })),
            },
          }),
          context({ slug }),
        );
        assert.equal(response.status, 200);
      }
    });

    after(async () => {
      delete process.env.CAIRN_MCP;
      delete process.env.CAIRN_READ_RATE_LIMIT;
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    it('initializes with a supported revision and lists every tool, read-only', async () => {
      const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
      assert.equal(init.status, 200);
      assert.equal(init.body!.result.protocolVersion, '2025-03-26');
      assert.equal(init.body!.result.serverInfo.name, 'cairn');
      const newest = await rpc('initialize', { protocolVersion: '1999-01-01' });
      assert.equal(newest.body!.result.protocolVersion, '2025-06-18');
      const listed = await rpc('tools/list', undefined);
      const names = listed.body!.result.tools.map((tool: Json) => tool.name);
      assert.equal(names.length, 11);
      assert.ok(names.includes('get_dashboard_data'));
      for (const tool of listed.body!.result.tools) assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal((await rpc('ping', undefined)).status, 200);
    });

    it('answers with no-store and Vary: Authorization, and sets no CORS header', async () => {
      const { response } = await rpc('ping', undefined);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('vary'), 'Authorization');
      assert.match(response.headers.get('content-type')!, /^application\/json/);
      for (const [name] of response.headers) assert.doesNotMatch(name, /^access-control-/);
    });

    it('runs every tool in process against seeded data, for a token', async () => {
      const { secret } = await issue('viewer');
      const as = { bearer: secret };
      assert.deepEqual((await call('list_sources', {}, as)).value, [{ id: 'jura', label: 'Jura' }]);
      const queries = (await call('list_queries', {}, as)).value as unknown as Json[];
      assert.deepEqual(
        queries
          .map((query) => query.slug)
          .filter((slug) => !builtinFragment(slug))
          .sort(),
        ['hush', 'open', 'tabled'],
      );
      assert.ok(queries.some((query) => query.slug === 'hex'));
      assert.equal((await call('list_queries', { search: 'hush' }, as)).value!.length, 1);
      assert.match((await call('get_query', { slug: 'hush' }, as)).value!.sql, /SELECT 1/);
      const result = (await call('get_query_result', { slug: 'open', network: 'jura', limit: 5 }, as)).value!;
      assert.deepEqual(result.rows, [[1]]);
      assert.equal(((await call('list_charts', {}, as)).value as unknown as Json[]).length, 2);
      const chart = (await call('get_chart', { id: charts.hush }, as)).value!;
      assert.match(chart.sql.sql, /SELECT 1/);
      assert.equal((await call('get_chart_data', { id: charts.open }, as)).isError, false);
      assert.equal(((await call('list_dashboards', {}, as)).value as unknown as Json[]).length, 2);
      const dashboard = (await call('get_dashboard', { slug: 'closed' }, as)).value!;
      assert.equal(dashboard.widgets.length, 2);
      const data = (await call('get_dashboard_data', { slug: 'closed' }, as)).value!;
      assert.equal(data.widgets.length, 2);
      const graph = (await call('get_lineage', {}, as)).value!;
      assert.ok(graph.nodes.some((node: Json) => node.id === 'query:hush'));
      assert.equal((await call('get_lineage', { focus: 'query:hush' }, as)).isError, false);
      // A tool failure is a result the model reads, with the reason.
      const missing = await call('get_query', { slug: 'nothing' }, as);
      assert.equal(missing.isError, true);
      assert.match(missing.text, /not readable by this caller|does not exist/);
      const bad = await call('get_query', {}, as);
      assert.equal(bad.isError, true);
    });

    it('shows an anonymous caller only public items', async () => {
      const queries = (await call('list_queries')).value as unknown as Json[];
      assert.deepEqual(queries.map((query) => query.slug).sort(), ['open', 'tabled']);
      assert.equal((await call('get_query', { slug: 'hush' })).isError, true);
      assert.equal((await call('get_dashboard', { slug: 'closed' })).isError, true);
      assert.equal((await call('get_dashboard', { slug: 'board' })).isError, false);
      assert.equal((await call('get_chart', { id: charts.open })).isError, false);
      assert.equal((await call('get_query_result', { slug: 'hush' })).isError, true);
      const graph = (await call('get_lineage')).value!;
      assert.equal(graph.nodes.some((node: Json) => node.id === 'query:hush'), false);
    });

    it('shows a viewer token what the viewer reads, and no editor-only data', async () => {
      const viewer = await issue('viewer');
      const admin = await issue('admin');
      const viewerGraph = (await call('get_lineage', {}, { bearer: viewer.secret })).value!;
      const adminGraph = (await call('get_lineage', {}, { bearer: admin.secret })).value!;
      assert.equal(viewerGraph.nodes.some((node: Json) => node.kind === 'table'), false);
      assert.equal(adminGraph.nodes.some((node: Json) => node.kind === 'table'), true, 'an editor sees tables');
      assert.equal((await call('get_query', { slug: 'hush' }, { bearer: viewer.secret })).isError, false);
    });

    it('answers 401 to a wrong, revoked or expired token, never anonymously', async () => {
      const revoked = await issue('viewer');
      await routes.token.DELETE(
        request('DELETE', `/api/v1/auth/tokens/${revoked.id}`, { cookie: cookies.viewer }),
        context({ id: revoked.id }),
      );
      const expired = await issue('viewer', { expiresInDays: 1 });
      await sql("UPDATE api_tokens SET expires_at = now() - interval '1 second' WHERE id = $1", [expired.id]);
      const bodies = new Set<string>();
      for (const bearer of [revoked.secret, expired.secret, `cairn_t_${'A'.repeat(43)}`, 'cairn_t_short']) {
        secrets.add(bearer);
        const { status, response } = await rpc('tools/list', undefined, { bearer });
        assert.equal(status, 401, 'tools/list');
        assert.equal(response.headers.get('www-authenticate'), 'Bearer');
        bodies.add(await response.clone().text());
        const ping = await rpc('ping', undefined, { bearer });
        assert.equal(ping.status, 401, 'even a ping is not answered anonymously');
      }
      assert.equal(bodies.size, 1, 'no token tells why it failed');
      // A credential that is not a Cairn token is not read as no credential.
      for (const authorization of ['Bearer abc', 'Basic Zm9vOmJhcg==', 'Bearer ']) {
        assert.equal((await rpc('ping', undefined, { authorization })).status, 401, authorization);
      }
    });

    it('ignores cookies: a session alone is anonymous, a session with a bad token is refused', async () => {
      for (const who of ['admin', 'viewer']) {
        assert.equal((await call('get_query', { slug: 'hush' }, { cookie: cookies[who] })).isError, true, who);
        const list = (await call('list_queries', {}, { cookie: cookies[who] })).value as unknown as Json[];
        assert.deepEqual(list.map((query) => query.slug).sort(), ['open', 'tabled'], who);
      }
      const bearer = `cairn_t_${'Z'.repeat(43)}`;
      assert.equal((await rpc('ping', undefined, { bearer, cookie: cookies.admin })).status, 401);
      // A token next to an administrator's cookie reads as the token's account.
      const viewer = await issue('viewer');
      const graph = (await call('get_lineage', {}, { bearer: viewer.secret, cookie: cookies.admin })).value!;
      assert.equal(graph.nodes.some((node: Json) => node.kind === 'table'), false);
    });

    it('refuses a request that carries an Origin, with or without a token', async () => {
      const { secret } = await issue('viewer');
      for (const origin of ['https://evil.example', 'https://cairn.test', 'null']) {
        assert.equal((await rpc('ping', undefined, { headers: { origin } })).status, 403, origin);
        assert.equal((await rpc('ping', undefined, { bearer: secret, headers: { origin } })).status, 403, origin);
      }
      assert.equal((await rpc('ping', undefined, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
      const cors = await send({}, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
      assert.equal(cors.response.status, 405);
      assert.equal(cors.response.headers.get('access-control-allow-origin'), null);
    });

    it('answers GET, DELETE and the other methods with 405 and Allow: POST', async () => {
      for (const method of ['GET', 'DELETE', 'PUT', 'PATCH', 'OPTIONS']) {
        const { response } = await send(undefined, { method });
        assert.equal(response.status, 405, method);
        assert.equal(response.headers.get('allow'), 'POST', method);
      }
    });

    it('refuses a body that is too big, of the wrong type or a batch', async () => {
      const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70 * 1024) } });
      assert.equal((await send(undefined, { raw: big })).response.status, 413);
      const lying = await send(undefined, { raw: big, headers: { 'content-length': '10' } });
      assert.ok([413, 400].includes(lying.response.status));
      for (const type of ['text/plain', 'application/x-www-form-urlencoded', null]) {
        assert.equal((await send({ jsonrpc: '2.0', id: 1, method: 'ping' }, { type })).response.status, 415, String(type));
      }
      const charset = await send({ jsonrpc: '2.0', id: 1, method: 'ping' }, { type: 'application/json; charset=utf-8' });
      assert.equal(charset.response.status, 200);
      const batch = await send([{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
      assert.equal(batch.response.status, 400);
      assert.match(batch.text, /Batches are not supported/);
      assert.equal((await send(undefined, { raw: '{not json' })).response.status, 400);
      const oldVersion = await rpc('ping', undefined, { headers: { 'mcp-protocol-version': '2020-01-01' } });
      assert.equal(oldVersion.status, 400);
      assert.equal((await rpc('ping', undefined, { headers: { 'mcp-protocol-version': '2025-06-18' } })).status, 200);
    });

    it('answers a notification with 202 and no body', async () => {
      const { response, text } = await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      assert.equal(response.status, 202);
      assert.equal(text, '');
    });

    it('answers 404 when CAIRN_MCP=off', async () => {
      process.env.CAIRN_MCP = 'off';
      try {
        assert.equal((await rpc('ping', undefined)).status, 404);
        assert.equal((await send(undefined, { method: 'GET' })).response.status, 404);
        const { secret } = await issue('viewer');
        assert.equal((await rpc('ping', undefined, { bearer: secret })).status, 404);
      } finally {
        delete process.env.CAIRN_MCP;
      }
      assert.equal((await rpc('ping', undefined)).status, 200);
    });

    it('answers 404 for every off spelling and stays on for anything else', async () => {
      try {
        for (const value of ['off', 'OFF', 'false', '0', 'no', ' no ']) {
          process.env.CAIRN_MCP = value;
          assert.equal((await rpc('ping', undefined)).status, 404, value);
        }
        for (const value of ['on', '1', 'yes', '']) {
          process.env.CAIRN_MCP = value;
          assert.equal((await rpc('ping', undefined)).status, 200, value);
        }
      } finally {
        delete process.env.CAIRN_MCP;
      }
    });

    it('keeps the text of an unexpected failure from the caller', async () => {
      // A lone surrogate makes the slug impossible to encode: the caller gets a plain error.
      const { status, body } = await rpc('tools/call', { name: 'get_query', arguments: { slug: '\ud800' } });
      assert.equal(status, 200);
      const error = body!.error as Json;
      assert.equal(error.message, 'Internal error');
    });

    it('never puts a token in an answer, even when a tool fails', async () => {
      const { secret } = await issue('viewer');
      const odd = await call('get_query', { slug: secret }, { bearer: secret });
      assert.equal(odd.isError, true);
      assert.equal(odd.text.includes(secret), false);
      assert.equal((await rpc(secret, undefined, { bearer: secret })).status, 200);
      assert.equal((await rpc('tools/call', { name: secret }, { bearer: secret })).status, 200);
    });

    it('rate limits per address and per token', async () => {
      process.env.CAIRN_READ_RATE_LIMIT = '3';
      lib.limits.resetReadLimits();
      try {
        const address = '192.0.2.50';
        for (let n = 0; n < 3; n += 1) assert.equal((await rpc('ping', undefined, { ip: address })).status, 200);
        const limited = await rpc('ping', undefined, { ip: address });
        assert.equal(limited.status, 429);
        assert.ok(Number(limited.response.headers.get('retry-after')) >= 1);
        assert.equal((await rpc('ping', undefined, { ip: '192.0.2.51' })).status, 200, 'another address is not limited');

        // One token from four addresses is still one budget.
        const { secret } = await issue('viewer');
        for (let n = 0; n < 3; n += 1) assert.equal((await rpc('ping', undefined, { bearer: secret, ip: next() })).status, 200);
        assert.equal((await rpc('ping', undefined, { bearer: secret, ip: next() })).status, 429);
        const other = await issue('viewer');
        assert.equal((await rpc('ping', undefined, { bearer: other.secret, ip: next() })).status, 200, 'another token is not limited');
      } finally {
        delete process.env.CAIRN_READ_RATE_LIMIT;
        lib.limits.resetReadLimits();
      }
    });

    it('counts an anonymous data call once against the address', async () => {
      process.env.CAIRN_READ_RATE_LIMIT = '4';
      lib.limits.resetReadLimits();
      try {
        const address = '192.0.2.60';
        const read = () =>
          rpc('tools/call', { name: 'get_query_result', arguments: { slug: 'open', network: 'jura', limit: 1 } }, { ip: address });
        // Twice each, these four would have been refused at the third.
        for (let n = 0; n < 4; n += 1) {
          const { status, body } = await read();
          assert.equal(status, 200, JSON.stringify(body));
          assert.notEqual((body!.result as Json).isError, true, JSON.stringify(body));
        }
        assert.equal((await read()).status, 429, 'the budget is four, not more');
      } finally {
        delete process.env.CAIRN_READ_RATE_LIMIT;
        lib.limits.resetReadLimits();
      }
    });

    it('does not let an outside request skip the limit by claiming it was counted', () => {
      process.env.CAIRN_READ_RATE_LIMIT = '2';
      lib.limits.resetReadLimits();
      try {
        const outside = () =>
          new Request('https://cairn.test/api/v1/queries/open/results', {
            headers: { 'x-forwarded-for': '192.0.2.61', 'x-cairn-counted': '1', 'x-mcp-counted': 'true' },
          });
        lib.limits.limitReader(outside());
        lib.limits.limitReader(outside());
        assert.throws(() => lib.limits.limitReader(outside()), { status: 429 });
        // Only a request this process marked is skipped, and only itself.
        const inner = outside();
        lib.limits.markCounted(inner);
        lib.limits.limitReader(inner);
        assert.throws(() => lib.limits.limitReader(outside()), { status: 429 });
      } finally {
        delete process.env.CAIRN_READ_RATE_LIMIT;
        lib.limits.resetReadLimits();
      }
    });

    it('cuts an answer at the size of the local server', async () => {
      const { render, MAX_CHARS } = await import('../mcp/src/protocol.ts');
      assert.equal(MAX_CHARS, 60_000);
      assert.ok(render({ x: 'y'.repeat(MAX_CHARS) }).length < MAX_CHARS + 200);
    });
  },
);
