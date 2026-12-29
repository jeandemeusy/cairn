import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Lineage, LineageKind } from '../app/(studio)/api';
import {
  around,
  graphOf,
  overviewOf,
  reach,
  search,
  type Entry,
} from '../app/(studio)/settings/lineage/lineage-model';

const node = (id: string, builtin = false) => ({
  id,
  kind: id.split(':')[0] as LineageKind,
  label: id.split(':')[1],
  detail: '',
  description: '',
  href: '',
  ...(builtin ? { builtin: true as const } : {}),
});

/** log → events → (daily, options); hex is a helper; two dashboards. */
const lineage: Lineage = {
  nodes: [
    node('table:log'),
    node('fragment:hex', true),
    node('fragment:events'),
    node('query:daily'),
    node('query:options'),
    node('query:orphan'),
    node('chart:bars'),
    node('chart:total'),
    node('chart:loose'),
    node('dashboard:one'),
    node('dashboard:two'),
  ],
  edges: [
    ['table:log', 'fragment:events'],
    ['fragment:hex', 'fragment:events'],
    ['fragment:events', 'query:daily'],
    ['fragment:hex', 'query:daily'],
    ['fragment:events', 'query:options'],
    ['query:daily', 'chart:bars'],
    ['query:daily', 'chart:total'],
    ['query:daily', 'chart:loose'],
    ['chart:bars', 'dashboard:one'],
    ['chart:total', 'dashboard:one'],
    ['chart:total', 'dashboard:two'],
    ['query:options', 'dashboard:two'],
    ['table:gone', 'query:daily'],
  ].map(([from, to]) => ({ from, to })),
};
const graph = graphOf(lineage);
const ids = (nodes: Array<{ id: string }>) => nodes.map(({ id }) => id);
const brief = (entries: Entry[]) =>
  entries.map(({ node: { id }, charts, filter }) => [
    id,
    ids(charts),
    filter ?? false,
  ]);

describe('lineage around an item', () => {
  it('puts a query’s charts with the dashboards they are on', () => {
    const daily = around(graph, 'query:daily');
    assert.deepEqual(brief(daily.inputs), [['fragment:events', [], false]]);
    assert.deepEqual(ids(daily.helpers), ['fragment:hex']);
    assert.deepEqual(ids(daily.tables), ['table:log']);
    assert.deepEqual(brief(daily.users), [
      ['chart:loose', [], false],
      ['dashboard:one', ['chart:bars', 'chart:total'], false],
      ['dashboard:two', ['chart:total'], false],
    ]);
    assert.deepEqual(daily.dashboards, []);
    assert.deepEqual(daily.affected, { charts: 3, dashboards: 2 });
  });

  it('puts a dashboard’s charts with their queries, and names its filters’', () => {
    const two = around(graph, 'dashboard:two');
    assert.deepEqual(brief(two.inputs), [
      ['query:daily', ['chart:total'], false],
      ['query:options', [], true],
    ]);
    assert.deepEqual(ids(two.tables), ['table:log']);
    assert.deepEqual(two.users, []);
  });

  it('says where a fragment, a table and a chart end up', () => {
    const events = around(graph, 'fragment:events');
    assert.deepEqual(brief(events.inputs), [['table:log', [], false]]);
    // The table is read directly: it is not repeated further out.
    assert.deepEqual(events.tables, []);
    assert.deepEqual(ids(events.dashboards), ['dashboard:one', 'dashboard:two']);
    assert.deepEqual(brief(around(graph, 'table:log').users), [
      ['fragment:events', [], false],
    ]);
    assert.deepEqual(brief(around(graph, 'chart:total').users), [
      ['dashboard:one', [], false],
      ['dashboard:two', [], false],
    ]);
  });

  it('lists what is shared and what nothing uses', () => {
    const overview = overviewOf(graph);
    assert.deepEqual(
      overview.dashboards.map(({ charts, queries }) => [charts, queries]),
      [
        [2, 1],
        [1, 2],
      ],
    );
    assert.deepEqual(
      overview.shared.map((entry) => [entry.node.id, entry.dashboards]),
      [
        ['fragment:events', 2],
        ['query:daily', 2],
      ],
    );
    assert.deepEqual(ids(overview.unused), ['query:orphan', 'chart:loose']);
    assert.equal(overview.tables[0].readers, 1);
  });

  it('finds items by every word, and survives a loop', () => {
    assert.deepEqual(ids(search(graph, 'dai')), ['query:daily']);
    assert.deepEqual(search(graph, '  '), []);
    const loop = graphOf({
      nodes: [node('fragment:a'), node('fragment:b')],
      edges: [
        { from: 'fragment:a', to: 'fragment:b' },
        { from: 'fragment:b', to: 'fragment:a' },
      ],
    });
    assert.deepEqual(ids(reach('fragment:a', loop.children)), ['fragment:b']);
  });
});
