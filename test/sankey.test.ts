import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { groupsOf, layoutSides } from '../app/viz/sankey-sides';
import {
  groupColumns,
  layoutSankey,
  mergeFlows,
  shortName,
  type Flow,
} from '../app/viz/sankey';
import { compileBuilder } from '../lib/viz/builder';
import { parseConfig, parseType } from '../lib/viz/config';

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

describe('Sankey between groups', () => {
  const between = (
    fromGroup: string,
    from: string,
    toGroup: string,
    to: string,
    value: number,
  ): Flow => ({ from, to, value, fromGroup, toGroup, row: [] });

  it('gives groups in a line a column each, whoever has no part before', () => {
    const flows = [
      between('client', 'c', 'relay', 'r', 3),
      between('relay', 'r', 'exit', 'e', 2),
      // Without groups this relay would stand among the clients, and this
      // exit, which is also a relay, in the middle.
      between('relay', 's', 'exit', 'r', 4),
    ];
    assert.deepEqual(
      [...groupColumns(flows)!.entries()],
      [
        ['client', 0],
        ['relay', 1],
        ['exit', 2],
      ],
    );
    const layout = layoutSankey(flows, box);
    assert.deepEqual(named(layout), ['0:c', '1:r', '1:s', '2:e', '2:r']);
    fits(layout);
  });

  it('is not a line when a group is skipped, goes back or to itself', () => {
    const line = between('a', '1', 'b', '2', 1);
    for (const flows of [
      [line, between('b', '2', 'c', '3', 1), between('a', '1', 'c', '3', 1)],
      [line, between('b', '2', 'a', '1', 1)],
      [line, between('b', '2', 'b', '3', 1)],
    ])
      assert.equal(groupColumns(flows), null);
    assert.equal(groupColumns([flow('a', 'b', 1)]), null);
  });

  it('draws a side for each group, inside the box and without overlap', () => {
    for (const count of [2, 3, 4, 5, 6])
      for (const [width, height] of [
        [900, 400],
        [360, 420],
      ]) {
        const flows = Array.from({ length: 160 }, (_, at) =>
          between(
            `g${at % count}`,
            `n${at % 40}`,
            `g${(at * 7 + 1) % count}`,
            `n${(at * 3) % 37}`,
            1 + (at % 9),
          ),
        );
        const { groups, nodes, links } = layoutSides(flows, {
          width,
          height,
          label: 90,
        });
        assert.equal(groups.length, count);
        // Every side is as long as the others, and filled from end to end.
        const spans = groups.map((group) => {
          const own = nodes.filter((node) => node.group === group);
          const [first, last] = [own[0], own.at(-1)!];
          return (
            Math.hypot(last.x - first.x, last.y - first.y) +
            (first.length + last.length) / 2
          );
        });
        assert.ok(Math.max(...spans) - Math.min(...spans) < 0.5, String(spans));
        const total = (list: Array<{ value: number }>) =>
          list.reduce((sum, { value }) => sum + value, 0);
        assert.equal(total(links), total(flows));
        for (const node of nodes) {
          const radians = (node.turn * Math.PI) / 180;
          for (const reach of [0, 90]) {
            const x = node.x + Math.cos(radians) * reach;
            const y = node.y + Math.sin(radians) * reach;
            assert.ok(x >= -1 && x <= width + 1, `${count} sides: ${x}`);
            assert.ok(y >= -1 && y <= height + 1, `${count} sides: ${y}`);
          }
          for (const other of nodes)
            if (other !== node && other.group === node.group)
              assert.ok(
                Math.hypot(other.x - node.x, other.y - node.y) >=
                  (other.length + node.length) / 2 + 12.9,
              );
          // Nothing is drawn beyond the side a name is on.
          for (const link of links) {
            const numbers = link.path.match(/-?\d+(\.\d+)?/g)!.map(Number);
            for (let at = 0; at < numbers.length; at += 2)
              assert.ok(
                (numbers[at] - node.x) * Math.cos(radians) +
                  (numbers[at + 1] - node.y) * Math.sin(radians) <
                  0.2,
              );
          }
          // What it sends and receives is what it is as long as.
          const own =
            total(links.filter((link) => link.source === node)) +
            total(links.filter((link) => link.target === node));
          assert.ok(Math.abs(own - node.value) < 0.001);
        }
      }
  });

  it('starts with the group that only sends', () => {
    assert.deepEqual(
      groupsOf([
        between('exit', 'e', 'relay', 'r', 90),
        between('client', 'c', 'relay', 'r', 3),
        between('client', 'c', 'exit', 'e', 1),
      ]),
      ['client', 'exit', 'relay'],
    );
  });

  it('reads the groups from two more columns of a simple chart', () => {
    const { encoding } = compileBuilder('sankey', {
      groups: ['a', 'b', 'c', 'd'].map((column) => ({ column })),
      measures: [{ fn: 'count', as: 'n' }],
    });
    assert.deepEqual(encoding, {
      x: 'a',
      row: 'b',
      fromGroup: 'c',
      toGroup: 'd',
      value: 'n',
    });
    assert.deepEqual(parseConfig({ encoding }).encoding, encoding);
  });
});
