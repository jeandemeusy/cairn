import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  displayOrder,
  nextFailed,
} from '../app/(studio)/dashboards/failed-tiles';
import { freshnessSummary } from '../app/(studio)/dashboards/freshness-summary';
import type { DataResponse } from '../app/(studio)/dashboards/widget-data';

test('tiles are ordered as drawn, not as stored', () => {
  assert.deepEqual(
    displayOrder([
      { id: 'below', top: 300, left: 0 },
      { id: 'right', top: 0, left: 400 },
      { id: 'left', top: 0, left: 0 },
    ]),
    ['left', 'right', 'below'],
  );
});

test('each visit takes the next failed tile, then wraps', () => {
  const order = ['a', 'b', 'c', 'd'];
  const failed = new Set(['d', 'b']);
  assert.equal(nextFailed(order, failed, null), 'b');
  assert.equal(nextFailed(order, failed, 'b'), 'd');
  assert.equal(nextFailed(order, failed, 'd'), 'b');
  assert.equal(nextFailed(order, new Set(['c']), 'c'), 'c');
});

test('a changed list of failures carries on from the last visit', () => {
  const order = ['a', 'b', 'c', 'd'];
  // `b` recovered since it was visited: carry on after it.
  assert.equal(nextFailed(order, new Set(['a', 'c']), 'b'), 'c');
  // The last visit is gone from the page: start over.
  assert.equal(nextFailed(order, new Set(['c']), 'gone'), 'c');
  assert.equal(nextFailed(order, new Set(), 'a'), null);
  assert.equal(nextFailed([], new Set(['a']), null), null);
});

const failure = (id: string) => ({
  id,
  state: 'error' as const,
  error: { status: 500, message: 'no' },
});

test('the failed count covers only the tiles shown', () => {
  const data: DataResponse = {
    vars: {},
    widgets: [failure('a'), failure('b'), { id: 'c', state: 'private' }],
  };
  assert.deepEqual(freshnessSummary(data, new Set(['b', 'c'])), {
    failed: ['b'],
    stale: 0,
  });
  assert.equal(freshnessSummary(data, new Set()), undefined);
  assert.equal(freshnessSummary(null, new Set(['a'])), undefined);
});
