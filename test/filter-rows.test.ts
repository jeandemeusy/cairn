import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { filterRows } from '../lib/viz/text';

const rows = [
  ['0xAbC123', 42, null],
  ['0xdef456', 7, { chain: 'gnosis' }],
  ['relay-one', 1000, true],
];

describe('table row filter', () => {
  it('keeps every row for an empty or blank filter', () => {
    assert.equal(filterRows(rows, ''), rows);
    assert.equal(filterRows(rows, '   '), rows);
  });

  it('matches any column, ignoring case and surrounding spaces', () => {
    assert.deepEqual(filterRows(rows, ' ABC1 '), [rows[0]]);
    assert.deepEqual(filterRows(rows, '1000'), [rows[2]]);
    assert.deepEqual(filterRows(rows, 'GNOSIS'), [rows[1]]);
    assert.deepEqual(filterRows(rows, 'true'), [rows[2]]);
  });

  it('matches nothing in an empty cell and returns no rows when nothing matches', () => {
    assert.deepEqual(filterRows(rows, 'null'), []);
    assert.deepEqual(filterRows(rows, 'zzz'), []);
  });
});
