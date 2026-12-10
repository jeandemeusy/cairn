import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  caretCell,
  charsPerRow,
  rowsPerLine,
} from '../app/(studio)/sql-wrap';

describe('sql editor wrapping', () => {
  it('fits characters into a row only while wrapping', () => {
    assert.equal(charsPerRow(false, 400, 8), null);
    assert.equal(charsPerRow(true, null, 8), null);
    assert.equal(charsPerRow(true, 400, 8), 50);
    assert.equal(charsPerRow(true, 3, 8), 1, 'never fewer than one');
  });

  it('gives each logical line the rows it wraps to', () => {
    const text = 'SELECT 1\n\n' + 'x'.repeat(25);
    assert.deepEqual(rowsPerLine(text, null), [1, 1, 1]);
    assert.deepEqual(rowsPerLine(text, 10), [1, 1, 3]);
    assert.deepEqual(rowsPerLine('x'.repeat(10), 10), [1], 'a full row does not wrap');
    assert.deepEqual(rowsPerLine('x'.repeat(11), 10), [2]);
  });

  it('places the caret in the wrapped text', () => {
    const text = 'aaaa\n' + 'b'.repeat(25) + '\ncc';
    assert.deepEqual(caretCell(text, 2, null), { row: 0, column: 2 });
    assert.deepEqual(caretCell(text, 7, null), { row: 1, column: 2 });
    assert.deepEqual(caretCell(text, 2, 10), { row: 0, column: 2 });
    // The second line starts at 5; its 13th character is the 3rd of its 2nd row.
    assert.deepEqual(caretCell(text, 5 + 12, 10), { row: 2, column: 2 });
    // After the 25-character line, on `cc`: 1 + 3 rows above.
    assert.deepEqual(caretCell(text, 5 + 25 + 1 + 1, 10), { row: 4, column: 1 });
  });
});
