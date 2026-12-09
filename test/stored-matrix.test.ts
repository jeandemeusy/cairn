import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  filterGroups,
  groupStored,
  newest,
  sourceColumns,
  summarize,
  type StoredEntry,
} from '../app/(studio)/settings/runs/stored-matrix';

const entry = (over: Partial<StoredEntry>): StoredEntry => ({
  id: Math.random().toString(36),
  slug: 'exits',
  title: 'Exits',
  kind: 'query',
  network: 'a',
  status: 'ready',
  rowCount: 1,
  builtAt: '2026-12-09T10:00:00Z',
  refresh: 'full',
  lastError: null,
  ...over,
});

describe('stored data grid', () => {
  it('has the configured sources first, then stray ones, dimmed', () => {
    const columns = sourceColumns(
      [entry({ network: 'old' }), entry({ network: 'b' })],
      ['a', 'b'],
    );
    assert.deepEqual(columns, [
      { id: 'a', configured: true },
      { id: 'b', configured: true },
      { id: 'old', configured: false },
    ]);
  });

  it('puts the sources of a query in one group', () => {
    const groups = groupStored([
      entry({ network: 'a' }),
      entry({ network: 'b' }),
      entry({ slug: 'head', title: 'Chain head', kind: 'fragment' }),
    ]);
    assert.equal(groups.length, 2);
    const exits = groups.find((group) => group.slug === 'exits')!;
    assert.deepEqual([...exits.cells.keys()], ['a', 'b']);
  });

  it('lists failures first, then queries before fragments', () => {
    const groups = groupStored([
      entry({ slug: 'z', title: 'Zed', kind: 'fragment' }),
      entry({ slug: 'b', title: 'Beta' }),
      entry({ slug: 'a', title: 'Alpha' }),
      entry({ slug: 'f', title: 'Faulty', kind: 'fragment', lastError: 'x' }),
    ]);
    assert.deepEqual(
      groups.map((group) => group.slug),
      ['f', 'a', 'b', 'z'],
    );
  });

  it('filters by text and by failure', () => {
    const groups = groupStored([
      entry({ slug: 'a', title: 'Alpha' }),
      entry({ slug: 'b', title: 'Beta', lastError: 'boom' }),
    ]);
    assert.deepEqual(
      filterGroups(groups, { text: 'alp', failedOnly: false }).map(
        (group) => group.slug,
      ),
      ['a'],
    );
    assert.deepEqual(
      filterGroups(groups, { text: '', failedOnly: true }).map(
        (group) => group.slug,
      ),
      ['b'],
    );
  });

  it('shows the newest of several parameter variants', () => {
    const older = entry({ builtAt: '2026-12-08T10:00:00Z' });
    const latest = entry({ builtAt: '2026-12-09T10:00:00Z' });
    assert.equal(newest([older, latest]), latest);
  });

  it('counts results, queries and failures', () => {
    assert.deepEqual(
      summarize([
        entry({ network: 'a' }),
        entry({ network: 'b', lastError: 'x' }),
        entry({ slug: 'other', title: 'Other' }),
      ]),
      { results: 3, queries: 2, failed: 1 },
    );
  });
});
