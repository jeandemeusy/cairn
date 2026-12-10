import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { interval, nextRefresh } from '../lib/viz/provenance-format';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();

describe('provenance wording', () => {
  it('words an interval in the largest whole unit', () => {
    assert.equal(interval(900), '15 min');
    assert.equal(interval(7_200), '2 h');
    assert.equal(interval(86_400), '1 d');
  });

  it('says a query without a schedule is on demand', () => {
    assert.equal(nextRefresh(minutesAgo(5), null, NOW), 'On demand');
  });

  it('counts from the last refresh to the next one', () => {
    assert.equal(nextRefresh(minutesAgo(5), 900, NOW), 'in 10m, every 15 min');
    assert.equal(nextRefresh(minutesAgo(60), 86_400, NOW), 'in 23h, every 1 d');
  });

  it('says when a refresh is due or has not happened yet', () => {
    assert.equal(nextRefresh(minutesAgo(20), 900, NOW), 'Due now, every 15 min');
    assert.equal(nextRefresh(null, 900, NOW), 'Scheduled, every 15 min');
  });
});
