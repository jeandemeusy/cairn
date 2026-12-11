import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { safeRedirect } from '../lib/safe-redirect';

describe('safeRedirect', () => {
  it('keeps same-site paths', () => {
    assert.equal(safeRedirect('/dashboards?x=1'), '/dashboards?x=1');
    assert.equal(safeRedirect('/queries/a#top'), '/queries/a#top');
    assert.equal(safeRedirect('/'), '/');
  });

  it('falls back to / for anything that leaves the site', () => {
    for (const payload of [
      '//evil.com',
      '/\\evil.com',
      '/%5Cevil.com',
      '/%09/evil.com',
      '/\t/evil.com',
      '/\n/evil.com',
      'https://evil.com',
      'evil.com',
      '',
      undefined,
      ['/a'],
    ]) {
      const result = safeRedirect(payload);
      assert.ok(
        result === '/' || !/^\/[/\\]/.test(result),
        `${String(payload)} -> ${result}`,
      );
      assert.equal(
        new URL(result, 'https://cairn.test').origin,
        'https://cairn.test',
      );
    }
  });

  it('never yields a protocol-relative result', () => {
    for (const payload of ['/\\evil.com', '/\t/evil.com', '//evil.com']) {
      assert.equal(safeRedirect(payload), '/');
    }
  });

  it('keeps a path with a malformed escape and refuses one that hides a bad escape next to it', () => {
    assert.equal(safeRedirect('/100%'), '/100%');
    assert.equal(safeRedirect('/a%zz'), '/a%zz');
    for (const payload of ['/%5c%zz', '/%5c%E0', '/%2F%', '/%2f/evil.com'])
      assert.equal(safeRedirect(payload), '/', payload);
  });
});
