import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { axisMax, niceTicks, paddedDomain } from '../app/viz/axis';

describe('niceTicks', () => {
  it('steps a round amount up to the maximum', () => {
    assert.deepEqual(niceTicks(366), [0, 100, 200, 300, 400]);
    assert.deepEqual(niceTicks(9), [0, 2.5, 5, 7.5, 10]);
    assert.deepEqual(niceTicks(1), [0, 0.25, 0.5, 0.75, 1]);
  });

  it('is round in megabytes for a volume held in gigabytes', () => {
    // 0.366 GB reads as 366 MB; ticks are 100 MB apart, not 0.095 GB.
    assert.deepEqual(niceTicks(0.366, { volume: true }), [
      0, 0.1, 0.2, 0.3, 0.4,
    ]);
    assert.deepEqual(niceTicks(12, { volume: true }), [0, 5, 10, 15]);
  });

  it('has nothing to draw for no or negative data', () => {
    assert.equal(niceTicks(0), null);
    assert.equal(niceTicks(Number.NaN), null);
  });
});

describe('axisMax', () => {
  const rows = [
    { a: 1, b: 2 },
    { a: 4, b: 3 },
  ];
  it('takes the biggest value, or the biggest stack', () => {
    assert.equal(axisMax(rows, ['a', 'b'], false), 4);
    assert.equal(axisMax(rows, ['a', 'b'], true), 7);
  });
  it('gives up on negative values and ignores gaps', () => {
    assert.equal(axisMax([{ a: -1 }], ['a'], false), null);
    assert.equal(axisMax([{ a: null }, { a: '3' }], ['a'], false), 3);
  });
});

describe('paddedDomain', () => {
  const day = 86_400_000;
  it('leaves half a day either side of dates', () => {
    assert.deepEqual(paddedDomain([0, 6 * day], true, true), [
      -day / 2,
      6.5 * day,
    ]);
  });
  it('uses the smallest gap, a day at most, for timestamps', () => {
    assert.deepEqual(paddedDomain([0, 3600_000, 10 * day], true, false), [
      -1_800_000,
      10 * day + 1_800_000,
    ]);
    assert.deepEqual(paddedDomain([0, 10 * day], true, false), [
      -day / 2,
      10.5 * day,
    ]);
  });
  it('handles a single point and numbers', () => {
    assert.deepEqual(paddedDomain([5], false, false), [4.5, 5.5]);
    assert.deepEqual(paddedDomain([10, 20], false, false), [5, 25]);
    assert.equal(paddedDomain([], false, false), null);
  });
});
