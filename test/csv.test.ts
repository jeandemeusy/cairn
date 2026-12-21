import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { csvCell } from '../lib/csv';

describe('csvCell', () => {
  it('neutralises cells a spreadsheet would run as a formula', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
      const cell = csvCell(`${lead}SUM(A1)`);
      assert.ok(
        cell.startsWith(`'${lead}`) || cell.startsWith(`"'${lead}`),
        JSON.stringify(cell),
      );
    }
  });

  it('leaves plain numbers alone', () => {
    for (const number of ['-5', '+1.5', '-1e3', '-.5'])
      assert.equal(csvCell(number), number);
    for (const text of ['-1+2', '=1', '@x'])
      assert.equal(csvCell(text), `'${text}`);
  });

  it('quotes commas, quotes and line breaks and leaves plain text alone', () => {
    assert.equal(csvCell('exit'), 'exit');
    assert.equal(csvCell('a,b'), '"a,b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvCell('a\r\nb'), '"a\r\nb"');
    assert.equal(csvCell('=1,2'), '"\'=1,2"');
  });
});
