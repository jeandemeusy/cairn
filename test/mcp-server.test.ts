import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';

import { createClient, parseToken } from '../mcp/src/api.ts';
import { handleLine, SUPPORTED_VERSIONS, type Server } from '../mcp/src/protocol.ts';
import { tools } from '../mcp/src/tools.ts';

// What an anonymous visitor reads from a small Cairn: one public dashboard with
// one chart on a public query, and one chart on a query that is private.
const API: Record<string, [number, unknown]> = {
  '/api/v1/networks': [200, { networks: [{ id: 'piz', label: 'Piz' }] }],
  '/api/v1/queries': [
    200,
    {
      queries: [
        { slug: 'clients', title: 'Clients', description: 'Active clients', kind: 'query', visibility: 'public', refreshSeconds: 3600, version: 2, updatedAt: 'x', createdBy: 'secret-user' },
        { slug: 'relay-options', title: 'Relay options', description: 'Choices', kind: 'query', visibility: 'unlisted', version: 1 },
      ],
    },
  ],
  '/api/v1/queries/clients': [
    200,
    { query: { slug: 'clients', title: 'Clients', kind: 'query', visibility: 'public', networks: ['piz'], current: { version: 2, sql: 'SELECT count(*) FROM clients' } } },
  ],
  '/api/v1/queries/hidden': [404, { error: 'No query "hidden"' }],
  '/api/v1/queries/clients/results': [200, { query: 'clients', columns: [{ name: 'n', type: 'bigint' }], rows: [['1']] }],
  '/api/v1/visualizations': [
    200,
    { visualizations: [{ id: 'c1', title: 'Active clients', type: 'number', query: 'clients' }, { id: 'c2', title: 'Hidden', type: 'table', query: 'hidden' }] },
  ],
  '/api/v1/visualizations/c1': [200, { visualization: { id: 'c1', title: 'Active clients', type: 'number', query: 'clients', config: { steps: [] } } }],
  '/api/v1/visualizations/c2': [200, { visualization: { id: 'c2', title: 'Hidden', type: 'table', query: 'hidden', config: {} } }],
  '/api/v1/visualizations/c1/data': [
    200,
    { queryVersion: 2, columns: [{ name: 'n', type: 'bigint' }], rows: Array.from({ length: 250 }, (_, i) => [String(i)]), truncated: false },
  ],
  '/api/v1/dashboards': [200, { dashboards: [{ slug: 'main', title: 'Main', description: 'The main one', charts: 1 }] }],
  '/api/v1/dashboards/main': [
    200,
    {
      dashboard: {
        slug: 'main', title: 'Main', variables: [{ name: 'range', type: 'range' }],
        widgets: [
          { id: 'w1', kind: 'visualization', visualization: { id: 'c1', title: 'Active clients', type: 'number', query: 'clients' } },
          { id: 'w2', kind: 'text', text: 'A note' },
        ],
      },
    },
  ],
  '/api/v1/dashboards/main/data': [
    200,
    { vars: { range: '7d' }, widgets: [{ id: 'w1', state: 'ok', data: { columns: [], rows: Array.from({ length: 30 }, (_, i) => [i]) } }, { id: 'w2', state: 'private' }] },
  ],
  '/api/v1/lineage': [
    200,
    {
      nodes: [
        { id: 'table:t', kind: 'table', label: 't' },
        { id: 'query:clients', kind: 'query', label: 'Clients' },
        { id: 'chart:c1', kind: 'chart', label: 'Active clients' },
        { id: 'dashboard:main', kind: 'dashboard', label: 'Main' },
        { id: 'query:other', kind: 'query', label: 'Other' },
      ],
      edges: [
        { from: 'table:t', to: 'query:clients' },
        { from: 'query:clients', to: 'chart:c1' },
        { from: 'chart:c1', to: 'dashboard:main' },
        { from: 'table:t', to: 'query:other' },
      ],
    },
  ],
};

function fakeServer(token?: string): { server: Server; requests: { url: URL; init: RequestInit }[] } {
  const requests: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = (async (input: URL, init: RequestInit) => {
    requests.push({ url: new URL(input), init });
    const [status, body] = API[new URL(input).pathname] ?? [404, { error: 'No such route' }];
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return {
    server: { name: 'cairn', version: 't', tools, client: createClient('https://cairn.test', fetchImpl, token) },
    requests,
  };
}

async function call(server: Server, name: string, args: object = {}) {
  const answer = (await handleLine(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    server,
  )) as { result: { content: { text: string }[]; isError: boolean } };
  const { text } = answer.result.content[0];
  return { text, isError: answer.result.isError, json: () => JSON.parse(text) };
}

describe('mcp protocol', () => {
  const { server } = fakeServer();
  const send = (message: object) => handleLine(JSON.stringify(message), server) as Promise<any>;

  it('echoes a protocol version it knows and offers its own otherwise', async () => {
    const known = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
    assert.equal(known.result.protocolVersion, '2024-11-05');
    const unknown = await send({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
    assert.equal(unknown.result.protocolVersion, SUPPORTED_VERSIONS[0]);
    assert.deepEqual(Object.keys(unknown.result.capabilities), ['tools']);
    assert.equal(unknown.result.serverInfo.name, 'cairn');
  });

  it('answers ping and stays silent on notifications', async () => {
    assert.deepEqual((await send({ jsonrpc: '2.0', id: 3, method: 'ping' })).result, {});
    assert.equal(await send({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  });

  it('lists every tool as read-only with an object schema', async () => {
    const { result } = await send({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
    assert.ok(result.tools.length >= 10);
    for (const tool of result.tools) {
      assert.equal(tool.annotations.readOnlyHint, true, tool.name);
      assert.equal(tool.inputSchema.type, 'object', tool.name);
      assert.ok(tool.description.length > 20, tool.name);
    }
    assert.equal(new Set(result.tools.map((tool: { name: string }) => tool.name)).size, result.tools.length);
  });

  it('rejects what is not a request', async () => {
    assert.equal((await handleLine('{nope', server) as any).error.code, -32700);
    assert.equal((await send({ id: 5, method: 'ping' })).error.code, -32600);
    assert.equal((await send({ jsonrpc: '2.0', id: 6, method: 'resources/list' })).error.code, -32601);
    assert.equal((await send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'drop_everything' } })).error.code, -32602);
  });
});

describe('mcp tools', () => {
  it('reads only, with no credentials, whatever is asked', async () => {
    const { server, requests } = fakeServer();
    for (const tool of tools) {
      const args: Record<string, string> = { slug: 'clients', id: 'c1', focus: 'query:clients' };
      await call(server, tool.name, args);
    }
    assert.ok(requests.length >= tools.length);
    for (const { url, init } of requests) {
      assert.equal(init.method, 'GET', url.pathname);
      assert.equal(init.credentials, 'omit', url.pathname);
      assert.ok(url.pathname.startsWith('/api/v1/'), url.pathname);
      const headers = Object.keys((init.headers ?? {}) as object).map((name) => name.toLowerCase());
      assert.deepEqual(headers.filter((name) => ['cookie', 'authorization'].includes(name)), []);
    }
  });

  it('lists and filters queries without leaking fields it was not meant to show', async () => {
    const { server } = fakeServer();
    const all = (await call(server, 'list_queries')).json();
    assert.deepEqual(all.map((query: { slug: string }) => query.slug), ['clients', 'relay-options']);
    assert.equal('createdBy' in all[0], false);
    const found = (await call(server, 'list_queries', { search: 'ACTIVE' })).json();
    assert.deepEqual(found.map((query: { slug: string }) => query.slug), ['clients']);
  });

  it('gives the SQL of a query', async () => {
    const { server } = fakeServer();
    const query = (await call(server, 'get_query', { slug: 'clients' })).json();
    assert.equal(query.sql, 'SELECT count(*) FROM clients');
    assert.equal(query.version, 2);
  });

  it('answers "what is chart X now, and which SQL made it"', async () => {
    const { server } = fakeServer();
    const chart = (await call(server, 'get_chart', { id: 'c1' })).json();
    assert.equal(chart.sql.sql, 'SELECT count(*) FROM clients');
    assert.equal(chart.sql.query, 'clients');
    const data = (await call(server, 'get_chart_data', { id: 'c1' })).json();
    assert.equal(data.rowsTotal, 250);
    assert.equal(data.rows.length, 100, 'rows are cut to the default limit');
    assert.equal((await call(server, 'get_chart_data', { id: 'c1', limit: 5 })).json().rows.length, 5);
  });

  it('says why the SQL of a chart is missing when its query is not public', async () => {
    const { server } = fakeServer();
    const chart = (await call(server, 'get_chart', { id: 'c2' })).json();
    assert.equal(chart.sql, null);
    assert.match(chart.note, /not public/);
  });

  it('turns filters into the API\'s v. and p. parameters', async () => {
    const { server, requests } = fakeServer();
    await call(server, 'get_chart_data', { id: 'c1', network: 'piz', variables: { range: '7d' } });
    const url = requests.at(-1)!.url;
    assert.equal(url.searchParams.get('v.range'), '7d');
    assert.equal(url.searchParams.get('network'), 'piz');
  });

  it('summarises a dashboard and trims each chart\'s rows', async () => {
    const { server } = fakeServer();
    const dashboard = (await call(server, 'get_dashboard', { slug: 'main' })).json();
    assert.deepEqual(dashboard.widgets[0], { kind: 'chart', widget: 'w1', chart: 'c1', title: 'Active clients', type: 'number', query: 'clients' });
    assert.equal(dashboard.widgets[1].text, 'A note');
    const data = (await call(server, 'get_dashboard_data', { slug: 'main' })).json();
    assert.equal(data.widgets[0].title, 'Active clients');
    assert.equal(data.widgets[0].data.rows.length, 10);
    assert.equal(data.widgets[0].data.rowsTotal, 30);
    assert.equal(data.widgets[1].state, 'private');
  });

  it('follows the lineage both ways from a node', async () => {
    const { server } = fakeServer();
    const graph = (await call(server, 'get_lineage', { focus: 'query:clients' })).json();
    assert.deepEqual(graph.nodes.map((node: { id: string }) => node.id).sort(), ['chart:c1', 'dashboard:main', 'query:clients', 'table:t']);
    assert.equal(graph.edges.length, 3, 'the edge to the unrelated query is left out');
    const unknown = await call(server, 'get_lineage', { focus: 'query:ghost' });
    assert.equal(unknown.isError, true);
  });

  it('reports a missing or private item as a result the model can read', async () => {
    const { server } = fakeServer();
    const result = await call(server, 'get_query', { slug: 'hidden' });
    assert.equal(result.isError, true);
    assert.match(result.text, /not public/);
  });

  it('refuses arguments of the wrong kind', async () => {
    const { server } = fakeServer();
    assert.equal((await call(server, 'get_query', {})).isError, true);
    assert.equal((await call(server, 'get_query', { slug: 7 })).isError, true);
    assert.equal((await call(server, 'get_chart_data', { id: 'c1', limit: -1 })).isError, true);
    assert.equal((await call(server, 'get_chart_data', { id: 'c1', variables: 'range=7d' })).isError, true);
  });

  it('encodes what it puts in a path', async () => {
    const { server, requests } = fakeServer();
    await call(server, 'get_query', { slug: '../admin/users' });
    assert.equal(requests.at(-1)!.url.pathname, '/api/v1/queries/..%2Fadmin%2Fusers');
  });
});

describe('mcp client', () => {
  it('names the retry wait when Cairn rate limits', async () => {
    const fetchImpl = (async () =>
      new Response('{"error":"Too many requests"}', { status: 429, headers: { 'retry-after': '12' } })) as unknown as typeof fetch;
    const server: Server = { name: 'cairn', version: 't', tools, client: createClient('https://cairn.test', fetchImpl) };
    const result = await call(server, 'list_queries');
    assert.equal(result.isError, true);
    assert.match(result.text, /retry in 12 s/);
  });

  it('says so when Cairn cannot be reached', async () => {
    const fetchImpl = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as unknown as typeof fetch;
    const server: Server = { name: 'cairn', version: 't', tools, client: createClient('https://cairn.test', fetchImpl) };
    const result = await call(server, 'list_sources');
    assert.equal(result.isError, true);
    assert.match(result.text, /Could not reach https:\/\/cairn.test/);
  });
});

const TOKEN = `cairn_t_${'a'.repeat(43)}`;

describe('mcp api token', () => {
  it('sends the bearer header exactly once per request when a token is set', async () => {
    const { server, requests } = fakeServer(TOKEN);
    await call(server, 'list_queries');
    await call(server, 'get_chart_data', { id: 'c1' });
    assert.ok(requests.length >= 2);
    for (const { url, init } of requests) {
      const headers = init.headers as Record<string, string>;
      const auth = Object.entries(headers).filter(([name]) => name.toLowerCase() === 'authorization');
      assert.deepEqual(auth, [['authorization', `Bearer ${TOKEN}`]], url.pathname);
      assert.equal(init.method, 'GET');
      assert.ok(!url.href.includes(TOKEN), 'not in the URL');
    }
  });

  it('sends no Authorization header without a token', async () => {
    const { server, requests } = fakeServer();
    await call(server, 'list_queries');
    for (const { init } of requests) {
      const names = Object.keys(init.headers as object).map((name) => name.toLowerCase());
      assert.ok(!names.includes('authorization'));
    }
  });

  it('says the token is invalid on 401 and does not leak it', async () => {
    const fetchImpl = (async () =>
      new Response(`{"error":"Invalid API token. ${TOKEN}"}`, { status: 401 })) as unknown as typeof fetch;
    const server: Server = { name: 'cairn', version: 't', tools, client: createClient('https://cairn.test', fetchImpl, TOKEN) };
    const result = await call(server, 'list_queries');
    assert.equal(result.isError, true);
    assert.match(result.text, /invalid, revoked or expired/);
    assert.doesNotMatch(result.text, /not found/i);
    assert.ok(!result.text.includes(TOKEN));
  });

  it('keeps the token out of every tool result and error', async () => {
    const { server } = fakeServer(TOKEN);
    for (const tool of tools) {
      for (const args of [{ slug: 'clients', id: 'c1', focus: 'query:clients' }, { slug: 'hidden', id: 'c2' }]) {
        const result = await call(server, tool.name, args);
        assert.ok(!result.text.includes(TOKEN), tool.name);
      }
    }
    const failing = (async (input: URL) => {
      throw new Error(`connect failed for ${input} with Bearer ${TOKEN}`);
    }) as unknown as typeof fetch;
    const broken: Server = { name: 'cairn', version: 't', tools, client: createClient('https://cairn.test', failing, TOKEN) };
    const result = await call(broken, 'list_sources');
    assert.equal(result.isError, true);
    assert.ok(!result.text.includes(TOKEN));
    const init = (await handleLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }), server)) as object;
    assert.ok(!JSON.stringify(init).includes(TOKEN));
  });

  it('parses CAIRN_TOKEN: trims, allows none, rejects anything else without echoing it', () => {
    assert.equal(parseToken(undefined), undefined);
    assert.equal(parseToken('  '), undefined);
    assert.equal(parseToken(`  ${TOKEN}\n`), TOKEN);
    assert.throws(() => parseToken('hunter2-secret'), (error: Error) => !error.message.includes('hunter2-secret'));
  });

  it('keeps the token out of 404 and other error bodies that repeat it', async () => {
    for (const status of [404, 500]) {
      const fetchImpl = (async () =>
        new Response(`{"error":"no such thing for ${TOKEN}"}`, { status })) as unknown as typeof fetch;
      const server: Server = { name: 'cairn', version: 't', tools, client: createClient('https://cairn.test', fetchImpl, TOKEN) };
      const result = await call(server, 'list_queries');
      assert.equal(result.isError, true);
      assert.ok(!result.text.includes(TOKEN), String(status));
    }
  });

  it('accepts only a well-formed token, sent over https or to this machine', () => {
    assert.equal(parseToken(` ${TOKEN}\n`, 'https://cairn.test'), TOKEN);
    assert.equal(parseToken(TOKEN, 'http://localhost:3000'), TOKEN);
    assert.equal(parseToken(undefined, 'http://cairn.test'), undefined);
    assert.throws(() => parseToken(`${TOKEN}x`), /not a Cairn API token/);
    assert.throws(() => parseToken(`${TOKEN.slice(0, -1)}!`), /not a Cairn API token/);
    assert.throws(() => parseToken(TOKEN, 'http://cairn.test'), /only sent over https/);
    for (const bad of [`${TOKEN}x`, TOKEN.slice(0, -1)]) {
      try {
        parseToken(bad);
      } catch (error) {
        assert.ok(!(error as Error).message.includes(bad));
      }
    }
  });

  it('refuses to start with a malformed CAIRN_TOKEN, without printing it', async () => {
    const main = path.join(import.meta.dirname, '..', 'mcp', 'src', 'main.ts');
    const env = { ...process.env, CAIRN_URL: 'http://127.0.0.1:1', CAIRN_TOKEN: 'not-a-token-value' };
    const child = spawn(process.execPath, [main], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(code, 1);
    assert.match(stderr, /CAIRN_TOKEN/);
    assert.ok(!stderr.includes('not-a-token-value'));
  });
});

describe('mcp source', () => {
  it('has no way to send anything but GET', () => {
    const dir = path.join(import.meta.dirname, '..', 'mcp', 'src');
    for (const file of readdirSync(dir)) {
      const source = readFileSync(path.join(dir, file), 'utf8');
      assert.doesNotMatch(source, /method:\s*['"`](?!GET)/i, file);
      assert.doesNotMatch(source, /\.(post|put|patch|delete)\(/i, file);
    }
  });
});

describe('mcp over stdio', () => {
  it('answers a client that speaks to the real process', async () => {
    const api = createServer((request, response) => {
      const [status, body] = API[request.url!.split('?')[0]] ?? [404, { error: 'No such route' }];
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    const { port } = api.address() as AddressInfo;
    const main = path.join(import.meta.dirname, '..', 'mcp', 'src', 'main.ts');
    const child = spawn(process.execPath, [main], {
      env: { ...process.env, CAIRN_URL: `http://127.0.0.1:${port}` },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const lines: string[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => lines.push(...String(chunk).split('\n').filter(Boolean)));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    for (const message of [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_chart', arguments: { id: 'c1' } } },
    ]) {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    }
    child.stdin.end();
    const code = await new Promise((resolve) => child.on('close', resolve));
    api.close();
    assert.equal(code, 0, stderr);
    const answers = lines.map((line) => JSON.parse(line));
    assert.deepEqual(answers.map((answer) => answer.id), [1, 2, 3], 'one answer per request, none for the notification');
    assert.equal(answers[0].result.serverInfo.name, 'cairn');
    assert.ok(answers[1].result.tools.length >= 10);
    assert.match(answers[2].result.content[0].text, /SELECT count/);
  });

  it('refuses to start without an address', async () => {
    const main = path.join(import.meta.dirname, '..', 'mcp', 'src', 'main.ts');
    const env = { ...process.env };
    delete env.CAIRN_URL;
    const child = spawn(process.execPath, [main], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(code, 1);
    assert.match(stderr, /CAIRN_URL/);
  });
});
