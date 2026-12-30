import assert from 'node:assert/strict';
import { test } from 'node:test';
import { figureChars, numberFigure, unitSuffix } from '../app/viz/kinds/number';
import { parseConfig, type Options } from '../lib/viz/config';

const figureOf = (value: unknown, options: Options, type = 'numeric') => {
  const { figure, unit } = numberFigure(
    { y: ['v'] },
    options,
    [{ name: 'v', type }],
    [[value]],
  );
  return [figure, unit];
};

test('the format’s unit is split from the figure', () => {
  assert.deepEqual(figureOf('0.123', { format: 'percent' }), ['12.3', '%']);
  assert.deepEqual(figureOf('0.0001', { format: 'percent' }), ['<0.1', '%']);
  assert.deepEqual(figureOf(1.5, { format: 'gigabytes' }), ['1.5', 'GB']);
  assert.deepEqual(figureOf(0.002, { format: 'gigabytes' }), ['2', 'MB']);
  assert.deepEqual(figureOf(1200, { format: 'compact' }), ['1.2K', '']);
});

test('a custom unit follows the figure, after the format’s own', () => {
  assert.deepEqual(figureOf(42, { unit: 'wxHOPR' }), ['42', 'wxHOPR']);
  assert.deepEqual(figureOf(0.5, { format: 'percent', unit: 'APY' }), [
    '50',
    '% APY',
  ]);
  // Text that is not a number is left whole.
  assert.deepEqual(figureOf('50%', { format: 'percent' }, 'text'), ['50%', '']);
});

test('a missing value and a date have no unit', () => {
  const options: Options = { unit: 'wxHOPR', format: 'percent' };
  assert.deepEqual(figureOf(null, options), ['—', '']);
  assert.deepEqual(figureOf('abc', { format: 'gigabytes', unit: 'x' }), [
    '—',
    '',
  ]);
  assert.deepEqual(
    numberFigure({ y: ['v'] }, options, [{ name: 'v', type: 'numeric' }], []),
    { figure: '—', unit: '', note: '' },
  );
  assert.equal(figureOf('2026-01-02', options, 'date')[1], '');
});

test('the unit counts towards the figure’s length at its own scale', () => {
  assert.equal(unitSuffix('%'), '%');
  assert.equal(unitSuffix('GB'), ' GB');
  assert.equal(figureChars('1,234', ''), 5);
  assert.equal(figureChars('12', 'GB'), 2 + 3 * 0.55);
  // A long unit has a line of its own and takes nothing from the number.
  assert.equal(figureChars('7,357', 'wxHOPR per relayed node'), 5);
});

test('the unit option is trimmed and limited', () => {
  const unit = (value: unknown) =>
    parseConfig({ options: { unit: value } }).options.unit;
  assert.equal(unit('  wxHOPR '), 'wxHOPR');
  assert.equal(unit('   '), undefined);
  assert.equal(unit('x'.repeat(40))?.length, 24);
  assert.throws(() => unit(3), /options\.unit/);
});
