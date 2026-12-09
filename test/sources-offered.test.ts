import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sourcesOffered } from '../lib/viz/dashboard-data';
import type { Variable } from '../lib/viz/store';

const all = ['gnosis', 'jura-prod', 'piz-palu-prod'];
const network = (extra: Partial<Variable>): Variable[] => [
  { name: 'network', label: 'Network', type: 'network', ...extra },
];

describe('sourcesOffered', () => {
  it('keeps every source for a query no dashboard shows', () => {
    assert.deepEqual(sourcesOffered([], all), all);
  });

  it('follows a restricted or fixed network variable', () => {
    assert.deepEqual(
      sourcesOffered(
        [{ variables: network({ networks: ['jura-prod', 'piz-palu-prod'] }) }],
        all,
      ),
      ['jura-prod', 'piz-palu-prod'],
    );
    assert.deepEqual(
      sourcesOffered([{ variables: network({ fixed: true, default: 'gnosis' }) }], all),
      ['gnosis'],
    );
  });

  it('takes the union over dashboards, and all when one is open', () => {
    const vpn = { variables: network({ networks: ['jura-prod'] }) };
    const tokens = { variables: network({ fixed: true, default: 'gnosis' }) };
    assert.deepEqual(sourcesOffered([vpn, tokens], all), ['gnosis', 'jura-prod']);
    assert.deepEqual(sourcesOffered([vpn, { variables: network({}) }], all), all);
    assert.deepEqual(sourcesOffered([vpn, { variables: [] }], all), all);
  });

  it('ignores restrictions that name no configured source', () => {
    assert.deepEqual(
      sourcesOffered([{ variables: network({ networks: ['elsewhere'] }) }], all),
      all,
    );
  });

  it('lets a list on the query win over what its dashboards offer', () => {
    const dashboards = [
      { variables: network({ networks: ['jura-prod', 'piz-palu-prod'] }) },
      { variables: [] },
    ];
    assert.deepEqual(sourcesOffered(dashboards, all, ['piz-palu-prod']), [
      'piz-palu-prod',
    ]);
    assert.deepEqual(sourcesOffered([], all, ['gnosis']), ['gnosis']);
  });

  it('ignores a list naming no configured source', () => {
    assert.deepEqual(
      sourcesOffered(
        [{ variables: network({ networks: ['jura-prod'] }) }],
        all,
        ['elsewhere'],
      ),
      ['jura-prod'],
    );
  });
});
