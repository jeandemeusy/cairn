import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sourcesByFragment, storedOn } from '../lib/query/fragment-sources';

describe('fragment sources', () => {
  it('stores a fragment where the queries reading it run', () => {
    const map = sourcesByFragment([
      { fragments: ['logs', 'hex'], sources: ['piz-palu-prod'] },
      { fragments: ['logs'], sources: ['jura-prod', 'piz-palu-prod'] },
    ]);
    assert.deepEqual(map.get('logs')?.sort(), ['jura-prod', 'piz-palu-prod']);
    assert.deepEqual(map.get('hex'), ['piz-palu-prod']);
  });

  it('keeps every source for a fragment no query reads', () => {
    const map = sourcesByFragment([
      { fragments: ['logs'], sources: ['piz-palu-prod'] },
    ]);
    assert.equal(storedOn(map, 'unused', 'gnosis'), true);
    assert.equal(storedOn(map, 'logs', 'piz-palu-prod'), true);
    assert.equal(storedOn(map, 'logs', 'gnosis'), false);
  });

  it('has nothing to say without readers', () => {
    assert.equal(sourcesByFragment([]).size, 0);
  });
});
