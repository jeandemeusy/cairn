import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { chartCacheKey, chartCacheTtlMs, isFresh } from '../lib/viz/cache-ttl';

const NAME = 'CAIRN_CHART_CACHE_SECONDS';

afterEach(() => {
  delete process.env[NAME];
});

describe('chart cache lifetime', () => {
  it('defaults to ten minutes', () => {
    assert.equal(chartCacheTtlMs(), 600_000);
  });

  it('is overridden by the environment', () => {
    process.env[NAME] = '30';
    assert.equal(chartCacheTtlMs(), 30_000);
  });

  it('falls back to the default for invalid or zero values', () => {
    for (const bad of ['0', '-5', 'abc', '']) {
      process.env[NAME] = bad;
      assert.equal(chartCacheTtlMs(), 600_000);
    }
  });

  it('recomputes an entry older than the lifetime', () => {
    assert.equal(isFresh(1_000, 1_000 + 599_999), true);
    assert.equal(isFresh(1_000, 1_000 + 600_000), false);
    process.env[NAME] = '5';
    assert.equal(isFresh(1_000, 1_000 + 6_000), false);
  });

  it('keys on the result tables, so a refreshed result bypasses a fresh entry', () => {
    const base = { config: { a: 1 }, vars: {}, multi: false };
    const before = chartCacheKey({ ...base, tables: ['result_1'] });
    assert.equal(before, chartCacheKey({ ...base, tables: ['result_1'] }));
    assert.notEqual(before, chartCacheKey({ ...base, tables: ['result_2'] }));
  });
});
