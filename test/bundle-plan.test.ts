import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  fieldsOf,
  hunksOf,
  isConflict,
  itemsOf,
  numberedDiff,
  summaryOf,
  wordsOf,
  type PlanItem,
} from '../app/(studio)/settings/bundles/bundle-plan';
import { diffLines } from '../app/(studio)/diff';

const item = (over: Partial<PlanItem>): PlanItem => ({
  kind: 'query',
  name: 'q',
  title: 'Q',
  action: 'update',
  ...over,
});

describe('a bundle’s review', () => {
  it('says what changes on an item’s line', () => {
    assert.deepEqual(
      summaryOf(
        item({
          sql: { before: 'a\nb', after: 'a\nc\nd' },
          changes: [{ field: 'refreshSeconds', before: '300', after: '3600' }],
        }),
      ),
      { lines: { added: 2, removed: 1 }, text: 'Refresh' },
    );
    assert.deepEqual(
      summaryOf(item({ sql: { before: 'a', after: 'a' }, changes: [] })),
      { text: '' },
    );
    assert.deepEqual(
      summaryOf(
        item({
          action: 'create',
          sql: { before: null, after: 'a\nb' },
          refreshSeconds: 3600,
        }),
      ),
      { text: '2 lines of SQL · every hour' },
    );
    assert.deepEqual(
      summaryOf(item({ action: 'keep', reason: 'used by Mine' })),
      { text: 'used by Mine' },
    );
  });

  it('shows the dashboards a file lacks as kept, or archived when asked', () => {
    const kept = item({ kind: 'dashboard', action: 'keep' });
    const archived = item({ kind: 'dashboard', action: 'archive' });
    const plan = {
      name: 'b',
      title: 'B',
      description: '',
      items: [item({}), kept],
      conflicts: 0,
      digest: 'd',
      otherDashboards: { count: 1, items: [archived] },
    };
    assert.deepEqual(itemsOf(plan, false), [item({}), kept]);
    assert.deepEqual(itemsOf(plan, true), [item({}), archived]);
  });

  it('names fields as the page does, and a chart’s SQL only once', () => {
    assert.deepEqual(
      fieldsOf(
        item({
          kind: 'chart',
          sql: { before: 'a', after: 'b' },
          changes: [
            { field: 'config.sql', before: 'a', after: 'b' },
            { field: 'config.options', before: 'none', after: '{}' },
            { field: 'refreshSeconds', before: '300', after: 'null' },
          ],
        }),
      ),
      [
        { label: 'Options', before: 'none', after: '{}' },
        { label: 'Refresh', before: 'every 5 minutes', after: 'not scheduled' },
      ],
    );
  });

  it('keeps only the lines around a change', () => {
    const before = Array.from({ length: 20 }, (_, n) => `line ${n}`);
    const after = before.with(10, 'changed');
    const hunks = hunksOf(diffLines(before.join('\n'), after.join('\n')), 2);
    assert.deepEqual(
      hunks.map((hunk) =>
        hunk.kind === 'gap'
          ? hunk.lines.length
          : hunk.lines.map((line) => line.text),
      ),
      [
        8,
        ['line 8', 'line 9', 'line 10', 'changed', 'line 11', 'line 12'],
        7,
      ],
    );
  });

  it('numbers a diff’s lines, and marks the words that differ', () => {
    const lines = numberedDiff(
      'SELECT a\nFROM t\nLIMIT 10',
      'SELECT a\nFROM t\nWHERE a > 1\nLIMIT 10',
    );
    assert.deepEqual(
      lines.map((line) => [line.before, line.after, line.kind]),
      [
        [1, 1, 'same'],
        [2, 2, 'same'],
        [null, 3, 'added'],
        [3, 4, 'same'],
      ],
    );
    const [gone, come] = numberedDiff('SELECT a FROM one', 'SELECT a FROM two');
    assert.deepEqual(gone.words, [
      { kind: 'same', text: 'SELECT a FROM ' },
      { kind: 'removed', text: 'one' },
    ]);
    assert.deepEqual(come.words, [
      { kind: 'same', text: 'SELECT a FROM ' },
      { kind: 'added', text: 'two' },
    ]);
    // Nothing in common: the whole line changed, and no word is worth marking.
    assert.equal(numberedDiff('alpha', 'omega')[0].words, undefined);
  });

  it('takes an edit made here or another’s item for a conflict', () => {
    assert.equal(isConflict(item({ localEdit: true })), true);
    // Edited only here: the bundle has nothing to put against it.
    assert.equal(isConflict(item({ localEdit: true, onlyHere: true })), false);
    assert.equal(isConflict(item({ action: 'replace' })), true);
    assert.equal(isConflict(item({})), false);
  });

  it('shows a change within a text word by word', () => {
    assert.deepEqual(wordsOf('every event, decoded', 'every new event, decoded'), [
      { kind: 'same', text: 'every ' },
      { kind: 'added', text: 'new ' },
      { kind: 'same', text: 'event, decoded' },
    ]);
    const long = 'word '.repeat(40);
    const [head] = wordsOf(`${long}a`, `${long}b`);
    assert.equal(head.kind, 'same');
    assert.ok(head.text.startsWith('…') && head.text.length < 40, head.text);
  });
});
