import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  layoutSankey,
  mergeFlows,
  shortName,
  type Flow,
} from '../app/viz/sankey';
import { compileBuilder } from '../lib/viz/builder';
import { parseType } from '../lib/viz/config';

const flow = (from: string, to: string, value: number): Flow => ({
  from,
  to,
  value,
  row: [from, to, value],
});
const box = { width: 600, height: 300 };
const named = (layout: ReturnType<typeof layoutSankey>) =>
  layout.nodes.map((node) => `${node.column}:${node.label}`).sort();

/** Everything inside the box, and no block over another. */
function fits(layout: ReturnType<typeof layoutSankey>, height = box.height) {
  for (const node of layout.nodes) {
    assert.ok(node.y >= -0.001, node.label);
    assert.ok(node.y + node.height <= height + 0.001, node.label);
    const below = layout.nodes.filter(
      (other) => other.column === node.column && other.y > node.y,
    );
    for (const other of below)
      assert.ok(other.y - (node.y + node.height) >= 12.9);
  }
  for (const link of layout.links) {
    for (const [node, middle] of [
      [link.source, link.y0],
      [link.target, link.y1],
    ] as const) {
      assert.ok(middle - link.thickness / 2 >= node.y - 0.001);
      assert.ok(
        middle + link.thickness / 2 <= node.y + node.height + 0.001,
      );
    }
  }
}

describe('Sankey layout', () => {
  it('adds up what goes the same way and leaves out what is nothing', () => {
    const merged = mergeFlows([
      flow('a', 'b', 1),
      flow('a', 'c', 5),
      flow('a', 'b', 2),
      flow('b', 'c', 0),
      flow('b', 'c', -3),
      flow('b', 'c', Number.NaN),
    ]);
    assert.deepEqual(
      merged.map(({ from, to, value, row }) => [from, to, value, row !== null]),
      [
        ['a', 'c', 5, true],
        ['a', 'b', 3, false],
      ],
    );
  });

  it('puts a name that receives and sends in between', () => {
    const layout = layoutSankey(
      [flow('client', 'relay', 3), flow('relay', 'exit', 2)],
      box,
    );
    assert.deepEqual(named(layout), ['0:client', '1:relay', '2:exit']);
    fits(layout);
  });

  it('keeps two sides when names send to each other, or to themselves', () => {
    for (const back of [flow('b', 'a', 1), flow('a', 'a', 1)]) {
      const layout = layoutSankey([flow('a', 'b', 3), back], box);
      assert.equal(layout.columns, 2);
      fits(layout);
    }
    const chain = Array.from({ length: 9 }, (_, at) =>
      flow(`n${at}`, `n${at + 1}`, 1),
    );
    assert.equal(layoutSankey(chain, box).columns, 2);
  });

  it('draws equal amounts equally thick', () => {
    const layout = layoutSankey(
      [flow('a', 'x', 4), flow('b', 'x', 2), flow('b', 'y', 2)],
      box,
    );
    const [first, second, third] = layout.links;
    assert.ok(Math.abs(first.thickness - 2 * second.thickness) < 0.001);
    assert.equal(second.thickness, third.thickness);
  });

  it('draws the smallest of a full column together, without losing any', () => {
    const flows = Array.from({ length: 200 }, (_, at) =>
      flow(`from ${at % 50}`, `to ${at}`, at + 1),
    );
    for (const height of [80, 300, 900]) {
      const layout = layoutSankey(flows, { width: 600, height });
      fits(layout, height);
      assert.ok(layout.nodes.length <= 40);
      const total = layout.links.reduce((sum, link) => sum + link.value, 0);
      assert.equal(total, 20_100);
      assert.ok(layout.nodes.some((node) => node.folded > 1));
      assert.ok(
        layout.links.every(
          (link) =>
            link.row === null || !(link.source.folded || link.target.folded),
        ),
      );
    }
  });

  it('has nothing to draw without flows or room', () => {
    assert.equal(layoutSankey([], box).nodes.length, 0);
    assert.equal(
      layoutSankey([flow('a', 'b', 1)], { width: 0, height: 9 }).nodes.length,
      0,
    );
  });

  it('shortens hashes in the middle and other names at the end', () => {
    assert.equal(shortName(`0x${'ab'.repeat(20)}`, 40), '0xabab…abab');
    assert.equal(shortName('a rather long name', 8), 'a rathe…');
    assert.equal(shortName('short', 8), 'short');
  });
});

describe('Sankey as a simple chart', () => {
  it('goes from the first group to the second', () => {
    assert.equal(parseType('sankey'), 'sankey');
    const { encoding } = compileBuilder('sankey', {
      groups: [{ column: 'source' }, { column: 'destination' }],
      measures: [{ fn: 'sum', columns: ['balance'], as: 'total' }],
    });
    assert.deepEqual(encoding, {
      x: 'source',
      row: 'destination',
      value: 'total',
    });
  });
});
