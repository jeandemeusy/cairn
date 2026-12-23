import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  stackingOf,
  stackingPatch,
  tabsOf,
} from '../app/(studio)/queries/option-tabs';
import { VISUALIZATION_TYPES } from '../lib/viz/config';

describe('chart settings tabs', () => {
  it('offers only the tabs a chart type has a use for', () => {
    assert.deepEqual(tabsOf('bar'), ['data', 'display', 'axes', 'series']);
    assert.deepEqual(tabsOf('pie'), ['data', 'display', 'series']);
    assert.deepEqual(tabsOf('table'), ['data', 'columns', 'display']);
    assert.deepEqual(tabsOf('heatmap'), ['data']);
    for (const type of VISUALIZATION_TYPES)
      assert.equal(tabsOf(type)[0], 'data');
  });
});

describe('stacking as one choice', () => {
  it('reads what charts already store', () => {
    assert.equal(stackingOf('bar', {}), 'none');
    assert.equal(stackingOf('bar', { stacked: true }), 'stacked');
    assert.equal(
      stackingOf('bar', { stacked: true, normalize: true }),
      'percent',
    );
    assert.equal(stackingOf('line', { stacked: true }), 'none');
  });

  it('writes one of the two options, never both', () => {
    for (const choice of ['none', 'stacked', 'percent'] as const) {
      const patch = stackingPatch(choice);
      assert.equal(stackingOf('area', patch), choice);
      assert.ok(!(patch.stacked && patch.normalize));
    }
  });
});
