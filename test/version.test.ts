import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { isOutdated, versionLabel } from '../app/(studio)/version-compare';
import { appVersion } from '../lib/version';
import packageJson from '../package.json' with { type: 'json' };

const SHA = '425a1b6'.padEnd(40, '0');
const OTHER = 'a20f7d6'.padEnd(40, '0');

describe('appVersion', () => {
  const before = process.env.CAIRN_COMMIT;
  afterEach(() => {
    if (before === undefined) delete process.env.CAIRN_COMMIT;
    else process.env.CAIRN_COMMIT = before;
  });

  it('gives the package version and the commit', () => {
    process.env.CAIRN_COMMIT = SHA;
    assert.deepEqual(appVersion(), {
      version: packageJson.version,
      commit: SHA,
    });
  });

  it('has no commit without CAIRN_COMMIT', () => {
    delete process.env.CAIRN_COMMIT;
    assert.equal(appVersion().commit, null);
  });

  it('refuses anything but a full commit hash', () => {
    for (const value of [
      '',
      '425a1b6',
      `${SHA}-dirty`,
      `${SHA}0`,
      'g'.repeat(40),
    ]) {
      process.env.CAIRN_COMMIT = value;
      assert.equal(appVersion().commit, null, value);
    }
  });
});

describe('version label and comparison', () => {
  const page = { version: '0.1.0', commit: SHA };

  it('writes the version with the short commit, or dev', () => {
    assert.equal(versionLabel(page), '0.1.0 · 425a1b6');
    assert.equal(versionLabel({ version: '0.1.0', commit: null }), 'dev');
  });

  it('is outdated only when both are known and differ', () => {
    assert.equal(isOutdated(page, { ...page }), false);
    assert.equal(isOutdated(page, { ...page, commit: OTHER }), true);
    assert.equal(isOutdated(page, { ...page, version: '0.2.0' }), true);
    assert.equal(isOutdated(page, { ...page, commit: null }), true);
    assert.equal(isOutdated(page, null), false);
    assert.equal(isOutdated(null, page), false);
  });
});
