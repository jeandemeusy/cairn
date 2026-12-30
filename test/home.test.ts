import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DashboardRecord, DashboardWidget } from '../app/(studio)/api';
import { needsAttention } from '../app/(studio)/attention-items';
import { pickDashboard, previewOf } from '../app/(studio)/preview';

const listed = [
  { slug: 'old', visibility: 'public' as const, updatedAt: '2026-01-01' },
  { slug: 'new', visibility: 'public' as const, updatedAt: '2026-03-01' },
  { slug: 'link', visibility: 'unlisted' as const, updatedAt: '2026-04-01' },
  { slug: 'mine', visibility: 'private' as const, updatedAt: '2026-05-01' },
];

test('a signed-out visitor is only shown a public dashboard', () => {
  assert.equal(pickDashboard(listed, false)?.slug, 'new');
  assert.equal(pickDashboard(listed.slice(2), false), undefined);
});

test('a signed-in visitor is shown the most recently updated one', () => {
  assert.equal(pickDashboard(listed, true)?.slug, 'mine');
});

function chart(
  id: string,
  {
    sql = 'select 1',
    query = 'q',
    options = {},
  }: { sql?: string; query?: string; options?: object } = {},
): DashboardWidget {
  return {
    id,
    kind: 'visualization',
    visualization: { query, config: { steps: [], sql, encoding: {}, options: {} } },
    text: '',
    width: 6,
    height: 280,
    options,
  } as unknown as DashboardWidget;
}

const variables: DashboardRecord['variables'] = [
  { name: 'network', label: 'Network', type: 'network' },
  { name: 'range', label: 'Range', type: 'range', default: '30d' },
  { name: 'client', label: 'Client', type: 'text' },
];

test('the preview takes the first chart tiles that have something to show', () => {
  const widgets = [
    { ...chart('heading'), kind: 'text' as const, visualization: null },
    chart('private', { query: '' }),
    chart('one-network', { options: { requires: 'network' } }),
    chart('client', { options: { requires: 'client' } }),
    ...['a', 'b', 'c', 'd', 'e'].map((id) => chart(id)),
  ];
  const preview = previewOf({ variables, widgets }, ['jura', 'gnosis']);
  assert.deepEqual(
    preview.widgets.map((widget) => widget.id),
    ['a', 'b', 'c', 'd'],
  );
  assert.equal(preview.network, 'all');
  assert.equal(preview.vars.range, '30d');
});

test('the preview follows the saved layout and the allowed data sources', () => {
  const at = (id: string, row: number) =>
    chart(id, { options: { layout: { row, column: 0 } } });
  const preview = previewOf(
    {
      variables: [
        {
          name: 'network',
          label: 'Network',
          type: 'network',
          networks: ['gnosis'],
        },
      ],
      widgets: [at('low', 9), at('high', 0)],
    },
    ['jura', 'gnosis'],
  );
  assert.deepEqual(
    preview.widgets.map((widget) => widget.id),
    ['high', 'low'],
  );
  assert.equal(preview.network, 'gnosis');
  assert.equal(preview.sources, 'gnosis');
});

test('each item needing attention is listed once, failures first', () => {
  const failing = (network: string) => ({
    slug: 'broken',
    title: 'Broken',
    kind: 'query' as const,
    network,
    error: null,
  });
  const health = [
    { slug: 'broken', title: 'Broken', networks: [{ id: 'jura', stale: true }] },
    { slug: 'old', title: 'Old', networks: [{ id: 'jura', stale: true }] },
    { slug: 'fine', title: 'Fine', networks: [{ id: 'jura', stale: false }] },
  ];
  assert.deepEqual(
    needsAttention([failing('jura'), failing('gnosis')], health).map(
      ({ slug, state, sources }) => [slug, state, sources],
    ),
    [
      ['broken', 'failed', ['jura', 'gnosis']],
      ['old', 'stale', ['jura']],
    ],
  );
  assert.deepEqual(needsAttention([], health.slice(2)), []);
});
