import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  alignedTicks,
  axisExtent,
  axisMax,
  hourTicks,
  niceTicks,
  linearBarAxis,
} from '../app/viz/axis';

describe('niceTicks', () => {
  it('steps a round amount up to the maximum', () => {
    assert.deepEqual(niceTicks(366), [0, 100, 200, 300, 400]);
    assert.deepEqual(niceTicks(9), [0, 2.5, 5, 7.5, 10]);
    assert.deepEqual(niceTicks(1), [0, 0.25, 0.5, 0.75, 1]);
  });

  it('is round in megabytes for a volume held in gigabytes', () => {
    // 0.366 GB reads as 366 MB; ticks are 100 MB apart, not 0.095 GB.
    assert.deepEqual(
      niceTicks(0.366, { volume: true }),
      [0, 0.1, 0.2, 0.3, 0.4],
    );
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

describe('axisExtent', () => {
  it('spans the lowest and highest value, zero included', () => {
    assert.deepEqual(axisExtent([{ a: 3 }, { a: 5 }], ['a'], false), {
      min: 0,
      max: 5,
    });
    assert.deepEqual(
      axisExtent([{ a: -2, b: 4 }, { a: null }], ['a', 'b'], false),
      {
        min: -2,
        max: 4,
      },
    );
  });
  it('stacks positive and negative values apart', () => {
    const rows = [
      { a: 3, b: -2, c: 1 },
      { a: 1, b: -5, c: -1 },
    ];
    assert.deepEqual(axisExtent(rows, ['a', 'b', 'c'], true), {
      min: -6,
      max: 4,
    });
  });
});

describe('alignedTicks', () => {
  it('gives both axes as many steps below and above zero', () => {
    // Left: a running total from -64 to 0. Right: daily flows, -12 to 5.
    const [left, right] = alignedTicks([
      { min: -64, max: 0 },
      { min: -12, max: 5 },
    ])!;
    assert.deepEqual(left, [-80, -60, -40, -20, 0, 20]);
    assert.deepEqual(right, [-20, -15, -10, -5, 0, 5]);
    assert.equal(left.indexOf(0), right.indexOf(0));
    assert.equal(left.length, right.length);
  });
  it('keeps each axis round when both are positive', () => {
    assert.deepEqual(
      alignedTicks([
        { min: 0, max: 366 },
        { min: 0, max: 9 },
      ]),
      [
        [0, 100, 200, 300, 400],
        [0, 2.5, 5, 7.5, 10],
      ],
    );
  });
  it('does not add a step for a float a hair over a tick', () => {
    const [, right] = alignedTicks([
      { min: 0, max: 3 },
      { min: 0, max: 0.30000000000000004 },
    ])!;
    assert.equal(right[right.length - 1], 0.3);
  });
  it('has nothing to align when an axis is empty', () => {
    assert.equal(
      alignedTicks([
        { min: 0, max: 0 },
        { min: -1, max: 1 },
      ]),
      null,
    );
  });
});

describe('linearBarAxis', () => {
  const day = 86_400_000;
  const domain = (xs: number[], temporal: boolean, isDay: boolean) =>
    linearBarAxis(xs, temporal, isDay, 1)?.domain;
  it('leaves half a day either side of dates', () => {
    assert.deepEqual(domain([0, 6 * day], true, true), [-day / 2, 6.5 * day]);
  });
  it('uses the smallest gap, a day at most, for timestamps', () => {
    assert.deepEqual(domain([0, 3600_000, 10 * day], true, false), [
      -1_800_000,
      10 * day + 1_800_000,
    ]);
    assert.deepEqual(domain([0, 10 * day], true, false), [
      -day / 2,
      10.5 * day,
    ]);
  });
  it('keeps an hour bucket an hour wide, however far apart they are', () => {
    const hour = day / 24;
    const at = (...hours: number[]) => domain(hours.map((h) => h * hour), true, false);
    assert.deepEqual(at(2, 14), [1.5 * hour, 14.5 * hour]);
    assert.deepEqual(at(14), [13.5 * hour, 14.5 * hour]);
    // The axis may end on a point for now.
    assert.deepEqual(at(2, 14, 26.4), [1.5 * hour, 26.9 * hour]);
    // Days at midnight, and moments off the hour, keep their own step.
    assert.deepEqual(at(0, 24), [-12 * hour, 36 * hour]);
    assert.deepEqual(at(2.5, 5.5), [hour, 7 * hour]);
  });
  it('covers a window of hours, whatever the data', () => {
    const hour = day / 24;
    const window = { from: 10 * hour, to: 34 * hour };
    const one = linearBarAxis([30 * hour], true, false, 1, window);
    assert.deepEqual(one?.domain, [9.5 * hour, 34.5 * hour]);
    assert.equal(one?.barSize, `${90 / 25}%`);
    // A lone bar at midnight is still an hour, and a date is still a day.
    const midnight = linearBarAxis([day], true, false, 1, window);
    assert.deepEqual(midnight, one);
    assert.deepEqual(linearBarAxis([day], true, true, 1, window)?.domain, [
      day / 2,
      1.5 * day,
    ]);
    assert.deepEqual(
      hourTicks(window).map((at) => at / hour),
      [12, 18, 24, 30],
    );
    assert.deepEqual(
      hourTicks({ from: 0, to: 47 * hour }).map((at) => at / hour),
      [0, 12, 24, 36],
    );
  });
  it('handles a single point and numbers', () => {
    assert.deepEqual(domain([5], false, false), [4.5, 5.5]);
    assert.deepEqual(domain([10, 20], false, false), [5, 25]);
  });
  it('makes a date bar one day wide, whatever the gaps between points', () => {
    // Dec 12, 16, 18 and 20: nine days on the axis, the smallest gap two.
    const xs = [0, 4 * day, 6 * day, 8 * day];
    assert.equal(linearBarAxis(xs, true, true, 1)?.barSize, '10%');
  });
  it('splits the step between bars side by side', () => {
    assert.equal(linearBarAxis([0, 8 * day], true, true, 2)?.barSize, '5%');
  });
  it('measures a short axis against a week at least', () => {
    const size = linearBarAxis([0, day], true, true, 1)?.barSize;
    assert.equal(size, `${Number((90 / 7).toPrecision(6))}%`);
  });
  it('uses the smallest gap for numbers', () => {
    assert.equal(
      linearBarAxis([0, 1, 2, 3, 4, 5, 6, 7, 8], false, false, 1)?.barSize,
      '10%',
    );
  });
  it('ignores points that are not finite', () => {
    assert.deepEqual(domain([NaN, 5, Infinity], false, false), [4.5, 5.5]);
  });
  it('has no axis without points and no size without bars', () => {
    assert.equal(linearBarAxis([], true, true, 1), null);
    assert.deepEqual(linearBarAxis([0], false, false, 0), {
      domain: [-0.5, 0.5],
      barSize: undefined,
    });
  });
});
