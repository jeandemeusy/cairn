import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  refreshPlan,
  runLimited,
} from '../app/(studio)/dashboards/refresh-plan';

const network = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  stale: false,
  status: 'ready',
  lastAttempt: null,
  ...over,
});
const ok = (id: string, networks: ReturnType<typeof network>[]) => ({
  id,
  state: 'ok',
  data: { networks },
});

describe('dashboard refresh plan', () => {
  it('picks stale and failed tiles and runs a shared query once per source', () => {
    const plan = refreshPlan(
      [
        { id: 'a', visualization: { query: 'q1' } },
        { id: 'b', visualization: { query: 'q1' } },
        { id: 'c', visualization: { query: 'q2' } },
        { id: 'd', visualization: { query: 'q3' } },
        { id: 'e', visualization: null },
      ],
      [
        ok('a', [network('jura', { stale: true }), network('gnosis')]),
        ok('b', [network('jura', { stale: true })]),
        ok('c', [network('jura', { lastAttempt: { status: 'failed' } })]),
        ok('d', [network('jura')]),
        { id: 'e', state: 'text' },
      ],
    );
    assert.equal(plan.tiles, 3);
    assert.deepEqual(plan.runs, [
      { query: 'q1', network: 'jura' },
      { query: 'q2', network: 'jura' },
    ]);
  });

  it('plans nothing for fresh, errored or hidden tiles', () => {
    const plan = refreshPlan(
      [
        { id: 'a', visualization: { query: 'q1' } },
        { id: 'b', visualization: { query: 'q2' } },
      ],
      [ok('a', [network('jura')]), { id: 'b', state: 'error' }],
    );
    assert.deepEqual(plan, { tiles: 0, runs: [] });
  });
});

describe('limited concurrency', () => {
  it('never runs more than the limit at once and reports failures', async () => {
    let active = 0;
    let peak = 0;
    const settled: number[] = [];
    const failures = await runLimited(
      [1, 2, 3, 4, 5, 6, 7],
      3,
      async (item) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        if (item === 4) throw new Error('boom');
      },
      (done) => settled.push(done),
    );
    assert.equal(peak, 3);
    assert.deepEqual(settled, [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].item, 4);
  });
});
