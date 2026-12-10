/**
 * The in-process table of the HTTP MCP endpoint must name every path a tool can
 * read. No database needed: the paths are read from the tools' source, and the
 * handlers are only looked up, not loaded.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { readHeaders, resolveRoute } from '../lib/mcp/client.ts';

const source = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mcp', 'src', 'tools.ts'),
  'utf8',
);

/** Every first argument of `client.get(`, with `${...}` read as one segment. */
function pathsRead(): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/client\.get\(\s*(['`])([^'`]*)\1/g)) {
    found.push(match[2].replace(/\$\{[^}]*\}/g, 'x'));
  }
  return found;
}

describe('mcp over http: in-process table', () => {
  it('covers every path the tools read', () => {
    const paths = pathsRead();
    assert.ok(paths.length >= 10, `found only ${paths.length} reads in tools.ts`);
    for (const read of paths) {
      assert.ok(resolveRoute(read), `no in-process route for ${read}`);
    }
  });

  it('reads no more than the tools do, and nothing that changes data', () => {
    for (const unknown of ['/auth/tokens', '/admin/users', '/run', '/runs', '/queries/a/run', '/queries/a/versions', '/schema', '/queries/a/b/c', '/']) {
      assert.equal(resolveRoute(unknown), null, unknown);
    }
    assert.equal(resolveRoute('/queries/%E0%A4%A'), null, 'a path that does not decode');
  });

  it('decodes the parameters of a path', () => {
    assert.deepEqual(resolveRoute('/queries/a%20b/results')?.params, { slug: 'a b' });
    assert.deepEqual(resolveRoute('/visualizations/c1/data')?.params, { id: 'c1' });
  });

  it('forwards only the credential, the host and the address to a read', () => {
    const from = new Request('https://cairn.test/mcp', {
      method: 'POST',
      headers: {
        authorization: 'Bearer cairn_t_x',
        cookie: 'cairn_session=secret',
        host: 'cairn.test',
        'x-forwarded-for': '192.0.2.1',
        'x-forwarded-host': 'evil.example',
        'x-real-ip': '192.0.2.9',
        'x-anything': 'injected',
        origin: 'https://evil.example',
      },
    });
    const kept = [...readHeaders(from).keys()].sort();
    assert.deepEqual(kept, ['accept', 'authorization', 'host', 'x-forwarded-for']);
  });

  it('also forwards the address header that CAIRN_CLIENT_IP_HEADER names', () => {
    process.env.CAIRN_CLIENT_IP_HEADER = 'X-Real-IP';
    try {
      const from = new Request('https://cairn.test/mcp', {
        method: 'POST',
        headers: { 'x-real-ip': '192.0.2.9', 'x-other': 'no' },
      });
      assert.deepEqual([...readHeaders(from).keys()].sort(), ['accept', 'x-real-ip']);
    } finally {
      delete process.env.CAIRN_CLIENT_IP_HEADER;
    }
  });
});
