import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DashboardWidget } from '../app/(studio)/api';
import { needsAttention } from '../app/(studio)/attention-items';
import { loadPreview, pickDashboards } from '../app/(studio)/preview';

const listed = (
  [
    ['old', 'public', '2026-01-01', 1],
    ['new', 'public', '2026-03-01', 1],
    ['empty', 'public', '2026-03-02', 0],
    ['link', 'unlisted', '2026-04-01', 1],
    ['mine', 'private', '2026-05-01', 1],
  ] as const
).map(([slug, visibility, updatedAt, charts]) => ({
  slug,
  visibility,
  updatedAt,
  charts,
}));
const slugs = (list: Array<{ slug: string }>) => list.map((item) => item.slug);

test('a signed-out visitor is only shown public dashboards', () => {
  assert.deepEqual(slugs(pickDashboards(listed, false)), ['new', 'old']);
  assert.deepEqual(pickDashboards(listed.slice(3), false), []);
});

test('a signed-in visitor is offered the three most recent with charts', () => {
  assert.deepEqual(slugs(pickDashboards(listed, true)), ['mine', 'link', 'new']);
});

function chart(id: string, query = 'q', options: object = {}) {
  return {
    id,
    kind: 'visualization',
    visualization: {
      query,
      config: { steps: [], encoding: {}, options: {} },
    },
    options,
  } as unknown as DashboardWidget;
}

/** Answers as the two routes do; `hidden` widgets come back without data. */
function server(
  boards: Record<string, DashboardWidget[]>,
  hidden: string[] = [],
) {
  const asked: string[][] = [];
  const get = async <T>(path: string): Promise<T> => {
    const url = new URL(path, 'https://cairn.test');
    const widgets = boards[url.pathname.split('/')[4]];
    if (!url.pathname.endsWith('/data'))
      return { dashboard: { variables: [], widgets } } as T;
    const ids = url.searchParams.getAll('widget');
    asked.push(ids);
    return {
      vars: {},
      widgets: ids.map((id) =>
        hidden.includes(id)
          ? { id, state: 'hidden' }
          : { id, state: 'ok', data: {} },
      ),
    } as T;
  };
  return { asked, get };
}

const candidates = ['first', 'second'].map((slug) => ({ slug, title: slug }));

test('only the tiles shown are asked for, past hidden ones', async () => {
  const widgets = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => chart(id));
  const { asked, get } = server({ first: widgets }, ['b']);
  const preview = await loadPreview(candidates, get);
  assert.deepEqual(
    preview?.tiles.map((tile) => tile.widget.id),
    ['a', 'c', 'd', 'e'],
  );
  assert.deepEqual(asked, [['a', 'b', 'c', 'd'], ['e']]);
});

test('tiles requiring an unset variable are not asked for again', async () => {
  const widgets = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((id) =>
    chart(id, 'q', { requires: 'node' }),
  );
  const { asked, get } = server(
    { first: widgets },
    widgets.map((widget) => widget.id),
  );
  assert.equal(await loadPreview(candidates.slice(0, 1), get), null);
  assert.equal(asked.length, 1);
});

test('the next dashboard is tried when one has nothing to draw', async () => {
  const at = (id: string, row: number) =>
    chart(id, 'q', { layout: { row, column: 0 } });
  const { get } = server({
    first: [chart('private', '')],
    second: [at('low', 9), at('high', 0)],
  });
  const preview = await loadPreview(candidates, get);
  assert.equal(preview?.slug, 'second');
  assert.deepEqual(
    preview?.tiles.map((tile) => tile.widget.id),
    ['high', 'low'],
  );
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
