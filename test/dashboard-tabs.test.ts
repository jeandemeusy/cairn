import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dashboardTabs } from '../lib/viz/dashboard-tabs';
import type { WidgetOptions } from '../lib/viz/dashboard-types';

const at = (column: number, row: number): WidgetOptions => ({
  layout: { column, row, unit: 'cells' },
});
const chart = (id: string, options: WidgetOptions = {}) => ({
  id,
  kind: 'visualization',
  text: '',
  options,
});
const heading = (id: string, options: WidgetOptions = {}) => ({
  id,
  kind: 'text',
  text: id,
  options,
});
const shape = (...args: Parameters<typeof dashboardTabs>) =>
  dashboardTabs(...args).map((tab) => [
    tab.title,
    tab.widgets.map((widget) => widget.id),
  ]);

describe('dashboard tabs', () => {
  it('starts a tab at each heading, after one for what comes before', () => {
    assert.deepEqual(
      shape([chart('a'), heading('Nodes'), chart('b'), chart('c')], 'Overview'),
      [
        ['Overview', ['a']],
        ['Nodes', ['b', 'c']],
      ],
    );
  });

  it('goes by where widgets are placed, not by the order they are stored in', () => {
    assert.deepEqual(
      shape(
        [
          heading('Nodes', at(0, 2)),
          chart('right', at(6, 3)),
          chart('left', at(0, 3)),
          chart('top', at(0, 0)),
        ],
        'Overview',
      ),
      [
        ['Overview', ['top']],
        ['Nodes', ['left', 'right']],
      ],
    );
  });

  it('keeps a tile saved on the row of its heading under it', () => {
    assert.deepEqual(
      shape([chart('a', at(0, 4)), heading('Nodes', at(0, 4))], 'Overview'),
      [['Nodes', ['a']]],
    );
  });

  it('puts widgets that were never placed last, in their order', () => {
    assert.deepEqual(
      shape(
        [chart('new'), heading('Later'), chart('newer'), chart('a', at(0, 0))],
        'Overview',
      ),
      [
        ['Overview', ['a', 'new']],
        ['Later', ['newer']],
      ],
    );
  });

  it('compares positions saved in pixels with those in cells', () => {
    const pixels = { layout: { column: 0, row: 250 } };
    assert.deepEqual(
      shape([chart('px', pixels), heading('Nodes', at(0, 2))], 'Overview', 100),
      [['Nodes', ['px']]],
    );
  });

  it('has no first tab without a tile for it, and one tab when empty', () => {
    assert.deepEqual(shape([heading('Nodes'), chart('a')], 'Overview'), [
      ['Nodes', ['a']],
    ]);
    assert.deepEqual(shape([], 'Overview'), [['Overview', []]]);
  });

  it('keeps an empty tab, and a text tile is no heading', () => {
    const text = { ...heading('words'), options: { textStyle: 'plain' as const } };
    assert.deepEqual(shape([text, heading('Empty')], 'Overview'), [
      ['Overview', ['words']],
      ['Empty', []],
    ]);
  });
});
