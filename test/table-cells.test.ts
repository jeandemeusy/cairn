import assert from 'node:assert/strict';
import { it } from 'node:test';
import { barFraction, barScale, signOf } from '../app/viz/table-cells';

it('reads the sign of a value, and none from what is not a number', () => {
  assert.deepEqual(
    [5, '-0.5', '0', '-0', '0.000', '9'.repeat(400), `-${'9'.repeat(400)}`].map(
      signOf,
    ),
    [1, -1, 0, 0, 0, 1, -1],
  );
  for (const value of [null, undefined, '', ' ', 'NaN', Number.NaN, 'abc'])
    assert.equal(signOf(value), null);
});

it('scales bars to the largest absolute value of all rows', () => {
  const rows = [['5'], [null], ['-20'], ['NaN'], ['10']];
  const scale = barScale(rows, 0);
  assert.equal(scale, 20);
  assert.deepEqual(
    rows.map((row) => barFraction(row[0], scale)),
    [0.25, 0, 1, 0, 0.5],
  );
  assert.equal(barFraction('0', scale), 0);
  assert.equal(barScale([['0'], [null]], 0), 0);
  assert.equal(barFraction('0', 0), 0);
});

it('keeps very large values within the cell', () => {
  const huge = '9'.repeat(400);
  const scale = barScale([[huge], ['-1']], 0);
  assert.equal(barFraction(huge, scale), 1);
  assert.ok(barFraction('-1', scale) >= 0);
  assert.equal(
    barFraction(
      '-9007199254740993',
      barScale([['18014398509481986']], 0),
    ),
    0.5,
  );
});

it('leaves an infinite value out of the scale of the others', () => {
  const scale = barScale([['Infinity'], ['-Infinity'], ['10'], ['5']], 0);
  assert.equal(scale, 10);
  assert.equal(barFraction('5', scale), 0.5);
  assert.equal(barFraction('Infinity', scale), 1);
});
