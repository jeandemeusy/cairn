import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  TOOLTIP_ROWS,
  domainOf,
  tickFormatFor,
  tipValue,
  toLinear,
  tooltipRows,
  xFormatFor,
} from '../app/viz/chart-format';
import type { DrawnSeries } from '../app/viz/series';

const series = (key: string): DrawnSeries => ({
  key,
  dataKey: key,
  label: key.toUpperCase(),
  color: '#000',
  picked: false,
  mark: 'line',
  axis: 'left',
  dashed: false,
  hidden: false,
});

describe('tooltipRows', () => {
  it('keeps rows with a number and a known series, in order', () => {
    const { rows, shown, rest, sum } = tooltipRows(
      [
        { dataKey: 'a', value: 1 },
        { dataKey: 'b', value: null },
        { dataKey: 'zz', value: 5 },
        { dataKey: 'c', value: '2' },
      ],
      [series('a'), series('b'), series('c')],
    );
    assert.deepEqual(
      rows.map((row) => row.entry.key),
      ['a', 'c'],
    );
    assert.equal(shown.length, 2);
    assert.equal(rest.length, 0);
    assert.equal(sum, 3);
  });

  it('lists the largest first and sums the overflow when there are many', () => {
    const keys = Array.from({ length: TOOLTIP_ROWS + 3 }, (_, i) => `s${i}`);
    const { shown, rest, sum } = tooltipRows(
      keys.map((key, i) => ({ dataKey: key, value: i })),
      keys.map(series),
    );
    assert.equal(shown.length, TOOLTIP_ROWS);
    assert.equal(shown[0].value, TOOLTIP_ROWS + 2);
    assert.deepEqual(
      rest.map((row) => row.value),
      [2, 1, 0],
    );
    assert.equal(sum, (keys.length * (keys.length - 1)) / 2);
  });

  it('always lists a running total, last, and leaves it out of the sum', () => {
    const keys = Array.from({ length: TOOLTIP_ROWS + 1 }, (_, i) => `s${i}`);
    const { rows, shown, rest, sum } = tooltipRows(
      [
        { dataKey: 'run', value: 1000 },
        ...keys.map((key) => ({ dataKey: key, value: 1 })),
      ],
      [{ ...series('run'), cumulative: true }, ...keys.map(series)],
    );
    assert.equal(rows.length, keys.length);
    assert.equal(shown.at(-1)?.entry.key, 'run');
    assert.equal(rest.length, 1);
    assert.equal(sum, keys.length);
  });
});

describe('tipValue', () => {
  it('shows a share when normalized and the series format otherwise', () => {
    assert.equal(
      tipValue(0.5, series('a'), () => 'compact', true),
      '50%',
    );
    assert.equal(
      tipValue(1500, series('a'), () => 'compact', false),
      '1.5K',
    );
  });
});

describe('domainOf', () => {
  it('is zero to one for shares', () => {
    assert.deepEqual(domainOf(undefined, true), [0, 1]);
  });

  it('starts at zero unless the axis is logarithmic or not zero-based', () => {
    assert.deepEqual(domainOf(undefined, false), [0, 'auto']);
    assert.deepEqual(domainOf({ log: true }, false), ['auto', 'auto']);
    assert.deepEqual(domainOf({ zero: false }, false), ['auto', 'auto']);
    assert.deepEqual(domainOf({ min: 5, max: 9 }, false), [5, 9]);
  });
});

describe('tickFormatFor', () => {
  it('follows the axis, then the series format, else compact', () => {
    assert.equal(tickFormatFor({}, 'left', true), 'percent');
    assert.equal(
      tickFormatFor({ yAxis: { format: 'bytes' } } as never, 'left', false),
      'bytes',
    );
    assert.equal(
      tickFormatFor({ format: 'gigabytes' }, 'right', false),
      'gigabytes',
    );
    assert.equal(
      tickFormatFor({ format: 'number' } as never, 'left', false),
      'compact',
    );
  });
});

describe('toLinear', () => {
  it('sorts numeric x values', () => {
    const out = toLinear([{ x: '3' }, { x: '1' }, { x: '2' }], false);
    assert.deepEqual(
      out.map((point) => point.x),
      [1, 2, 3],
    );
  });

  it('uses epoch milliseconds for dates', () => {
    const out = toLinear([{ x: '2024-01-02' }, { x: '2024-01-01' }], true);
    assert.equal(out[0].x, Date.parse('2024-01-01'));
  });

  it('leaves the data alone when an x is not a number', () => {
    const data = [{ x: 'a' }, { x: '1' }];
    assert.equal(toLinear(data, false), data);
  });
});

describe('xFormatFor', () => {
  const hours = [
    { x: '2026-12-27T22:00:00.000Z' },
    { x: '2026-12-27T23:00:00.000Z' },
  ];
  const days = [
    { x: '2026-12-26T00:00:00.000Z' },
    { x: '2026-12-27T00:00:00.000Z' },
  ];

  it('adds the hour to a day when several points share it', () => {
    assert.equal(xFormatFor(hours, 'timestamptz', 'date'), 'datetime');
    const one = [{ x: '2026-12-27T00:00:00.000Z' }];
    assert.equal(xFormatFor(one, 'timestamptz', 'date', true), 'datetime');
    const linear = hours.map(({ x }) => ({ x: Date.parse(x) }));
    assert.equal(xFormatFor(linear, 'timestamptz', 'date'), 'datetime');
  });

  it('keeps the format otherwise', () => {
    assert.equal(xFormatFor(days, 'timestamptz', 'date'), 'date');
    assert.equal(xFormatFor(hours, 'timestamptz', 'time'), 'time');
    assert.equal(xFormatFor(hours, 'timestamptz', undefined), undefined);
    assert.equal(xFormatFor([{ x: '2026-12-27' }], 'date', 'date'), 'date');
  });
});
