import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  allowedSources,
  restricts,
  restrictTargets,
} from '../lib/query/sources';

const configured = ['piz-palu-prod', 'jura-prod', 'gnosis'];

describe('query sources', () => {
  it('allows every configured source without a list', () => {
    assert.deepEqual(allowedSources(null, configured), configured);
    assert.deepEqual(allowedSources([], configured), configured);
  });

  it('allows only the listed sources, in configured order', () => {
    assert.deepEqual(allowedSources(['gnosis', 'piz-palu-prod'], configured), [
      'piz-palu-prod',
      'gnosis',
    ]);
  });

  it('ignores a list naming no configured source', () => {
    assert.deepEqual(allowedSources(['elsewhere'], configured), configured);
    assert.equal(restricts(['elsewhere'], configured), false);
    assert.equal(restricts(['gnosis', 'elsewhere'], configured), true);
  });

  it('keeps the targets a list allows', () => {
    const targets = configured.map((id) => ({ id }));
    assert.deepEqual(restrictTargets(targets, ['piz-palu-prod'], configured), [
      { id: 'piz-palu-prod' },
    ]);
    assert.equal(restrictTargets(targets, null, configured), targets);
  });

  it('leaves nothing for a source the query is not allowed on', () => {
    assert.deepEqual(
      restrictTargets([{ id: 'jura-prod' }], ['piz-palu-prod'], configured),
      [],
    );
  });
});
