import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

import { NextRequest } from 'next/server';
import nextConfig from '../next.config';
import {
  embedOrigins,
  embedPolicy,
  frameAncestors,
  isEmbedPath,
} from '../lib/embed/origins';
import { contentSecurityPolicy, proxy } from '../proxy';

// Next's own matcher, the one `headers()` sources are compiled with.
const { pathToRegexp } = createRequire(import.meta.url)(
  'next/dist/compiled/path-to-regexp',
) as { pathToRegexp: (source: string) => RegExp };

describe('embed origins', () => {
  it('keeps well-formed origins and drops the rest', () => {
    assert.deepEqual(
      embedOrigins(
        ' https://wiki.example.org/ , http://localhost:3001,https://*.example.com ,https://wiki.example.org',
      ),
      ['https://wiki.example.org', 'http://localhost:3001', 'https://*.example.com'],
    );
  });

  it('refuses anything that could add a directive or admit everyone', () => {
    for (const bad of [
      '*',
      'https://*',
      'https://*.com',
      'https://a.example.org; script-src *',
      "https://a.example.org 'self'",
      'https://a.example.org/path',
      'ftp://a.example.org',
      'a.example.org',
      "'none'",
      'https://exa mple.org',
      'https://a.example.org\r\nSet-Cookie: x=1',
    ]) {
      assert.deepEqual(embedOrigins(bad), [], bad);
    }
    assert.deepEqual(embedOrigins(undefined), []);
    assert.deepEqual(embedOrigins(''), []);
    assert.deepEqual(embedOrigins('*'), [], 'a list never holds the wildcard');
  });

  it('is the embed route only', () => {
    assert.equal(isEmbedPath('/embed/abc'), true);
    assert.equal(isEmbedPath('/embed'), true);
    for (const path of ['/', '/dashboards/embed', '/embedded', '/embed-x/abc', '/api/v1/embed/x', '/Embed/abc']) {
      assert.equal(isEmbedPath(path), false, path);
    }
  });

  it('allows framing on the embed route, and nowhere else', () => {
    const origins = 'https://wiki.example.org';
    assert.equal(frameAncestors('/embed/abc', origins), origins);
    assert.equal(frameAncestors('/dashboards/x', origins), "'none'");
    assert.equal(frameAncestors('/api/v1/dashboards', origins), "'none'");
    assert.equal(frameAncestors('/embed/abc', 'none'), "'none'");
  });

  it('allows any site by default, and says so explicitly', () => {
    for (const value of [undefined, '', '  ', ',', '*', ' * ', 'https://a.example.org,*']) {
      assert.deepEqual(embedPolicy(value).mode, 'any', String(value));
      assert.equal(frameAncestors('/embed/abc', value), '*', String(value));
    }
  });

  it('never opens framing on the other routes, whatever the setting', () => {
    for (const value of [undefined, '*', 'https://wiki.example.org']) {
      for (const path of ['/', '/dashboards/x', '/api/v1/dashboards', '/embedded', '/settings']) {
        assert.equal(frameAncestors(path, value), "'none'", `${path} with ${value}`);
      }
    }
  });

  it('can be turned off, and a typo does not open it', () => {
    for (const value of ['none', ' None ', 'none,https://a.example.org']) {
      assert.equal(embedPolicy(value).mode, 'none', value);
      assert.equal(frameAncestors('/embed/abc', value), "'none'", value);
    }
    for (const value of ['wiki.example.org', 'https://*.org', 'https://a.example.org;x', 'foo']) {
      assert.equal(embedPolicy(value).mode, 'none', value);
      assert.equal(frameAncestors('/embed/abc', value), "'none'", value);
    }
    assert.deepEqual(embedPolicy('https://wiki.example.org'), {
      mode: 'list',
      origins: ['https://wiki.example.org'],
    });
  });
});

describe('the Content-Security-Policy', () => {
  it('forbids framing unless told which sites may', () => {
    assert.match(contentSecurityPolicy('n'), /frame-ancestors 'none'(;|$)/);
    assert.match(
      contentSecurityPolicy('n', 'https://wiki.example.org https://*.example.com'),
      /frame-ancestors https:\/\/wiki\.example\.org https:\/\/\*\.example\.com$/,
    );
  });

  it('lets any site frame an embed by default, and nothing else', () => {
    const before = process.env.CAIRN_EMBED_ORIGINS;
    delete process.env.CAIRN_EMBED_ORIGINS;
    try {
      const policy = (path: string) =>
        proxy(new NextRequest(`https://cairn.test${path}`)).headers.get('content-security-policy');
      assert.match(policy('/embed/cairn_e_x')!, /frame-ancestors \*$/);
      for (const path of ['/', '/dashboards/gnosis-vpn', '/api/v1/dashboards']) {
        assert.match(policy(path)!, /frame-ancestors 'none'$/, path);
      }
    } finally {
      if (before !== undefined) process.env.CAIRN_EMBED_ORIGINS = before;
    }
  });

  it('is set per request by the proxy, from the environment', () => {
    const before = process.env.CAIRN_EMBED_ORIGINS;
    process.env.CAIRN_EMBED_ORIGINS = 'https://wiki.example.org';
    try {
      const policy = (path: string) =>
        proxy(new NextRequest(`https://cairn.test${path}`)).headers.get('content-security-policy');
      assert.match(policy('/embed/cairn_e_x')!, /frame-ancestors https:\/\/wiki\.example\.org$/);
      for (const path of ['/', '/dashboards/gnosis', '/queries', '/api/v1/dashboards', '/embedded', '/settings']) {
        assert.match(policy(path)!, /frame-ancestors 'none'$/, path);
      }
    } finally {
      if (before === undefined) delete process.env.CAIRN_EMBED_ORIGINS;
      else process.env.CAIRN_EMBED_ORIGINS = before;
    }
  });
});

describe('X-Frame-Options', () => {
  it('is DENY on every route but the embed route', async () => {
    const rules = (await nextConfig.headers!()) as Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
    const denied = (path: string) =>
      rules.some(
        (rule) =>
          pathToRegexp(rule.source).test(path) &&
          rule.headers.some((header) => header.key === 'X-Frame-Options' && header.value === 'DENY'),
      );
    for (const path of [
      '/',
      '/dashboards/gnosis-vpn',
      '/queries',
      '/settings/users',
      '/login',
      '/api/v1/dashboards',
      '/api/v1/dashboards/x/embeds',
      '/_next/static/chunk.js',
      '/embedded',
      '/embed-x/abc',
      '/embeds',
      '/dashboards/embed/x',
    ]) {
      assert.equal(denied(path), true, `${path} must stay DENY`);
    }
    for (const path of ['/embed', '/embed/cairn_e_abc']) {
      assert.equal(denied(path), false, `${path} is the one route that may be framed`);
    }
  });

  it('keeps the other security headers on the embed route', async () => {
    const rules = (await nextConfig.headers!()) as Array<{
      source: string;
      headers: Array<{ key: string }>;
    }>;
    const keys = rules
      .filter((rule) => pathToRegexp(rule.source).test('/embed/cairn_e_abc'))
      .flatMap((rule) => rule.headers.map((header) => header.key));
    assert.ok(keys.includes('X-Content-Type-Options'));
    assert.ok(keys.includes('Referrer-Policy'));
    assert.ok(keys.includes('Permissions-Policy'));
    assert.equal(keys.includes('X-Frame-Options'), false);
  });
});
