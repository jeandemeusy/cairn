import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  TABLE_ROWS,
  cappedNote,
  cartesianTable,
  chartLabel,
  sliceTable,
  visibleSeries,
} from '../app/viz/chart-table';
import type { DrawnSeries } from '../app/viz/series';

const series = (key: string, label = key): DrawnSeries => ({
  key,
  dataKey: `s:${key}`,
  label,
  color: '#000',
  picked: false,
  mark: 'line',
  axis: 'left',
  dashed: false,
  hidden: false,
});

describe('cartesianTable', () => {
  const base = {
    series: [series('a', 'Alpha'), series('b', 'Beta')],
    xType: 'text',
    corner: 'Day',
    formatOf: () => 'compact' as const,
    percent: false,
  };

  it('lists a row per point and a column per series, formatted as the tooltip is', () => {
    const table = cartesianTable({
      ...base,
      data: [
        { x: 'mon', 's:a': 1500, 's:b': null },
        { x: 'tue', 's:a': 2, 's:b': 3_000_000 },
      ],
    });
    assert.equal(table.corner, 'Day');
    assert.deepEqual(table.columns, ['Alpha', 'Beta']);
    assert.deepEqual(table.rows, [
      { head: 'mon', cells: ['1.5K', '–'] },
      { head: 'tue', cells: ['2', '3M'] },
    ]);
    assert.equal(table.note, null);
  });

  it('shows shares when normalized', () => {
    const table = cartesianTable({
      ...base,
      percent: true,
      data: [{ x: 'a', 's:a': 0.25, 's:b': 0.75 }],
    });
    assert.deepEqual(table.rows[0].cells, ['25%', '75%']);
  });

  it('caps the rows and says how many there are', () => {
    const data = Array.from({ length: TABLE_ROWS + 37 }, (_, at) => ({
      x: `p${at}`,
      's:a': at,
      's:b': at,
    }));
    const table = cartesianTable({ ...base, data });
    assert.equal(table.rows.length, TABLE_ROWS);
    assert.equal(table.rows[0].head, 'p0');
    assert.equal(table.note, 'Showing the first 200 of 237 rows');
  });
});

describe('cappedNote', () => {
  it('is silent when every row is listed', () => {
    assert.equal(cappedNote(200, 200), null);
    assert.equal(cappedNote(3, 3), null);
  });

  it('groups thousands', () => {
    assert.equal(cappedNote(1234, 200), 'Showing the first 200 of 1,234 rows');
  });
});

describe('sliceTable', () => {
  it('gives each slice its value and its share of the total', () => {
    const table = sliceTable({
      slices: [
        { label: 'one', value: 750 },
        { label: 'two', value: 250 },
      ],
      total: 1000,
      format: 'number',
    });
    assert.deepEqual(table.columns, ['Value', 'Share']);
    assert.equal(table.rows[0].head, 'one');
    assert.equal(table.rows[0].cells[1], '75%');
    assert.equal(table.rows[1].cells[1], '25%');
  });

  it('has no share of an empty total', () => {
    const table = sliceTable({
      slices: [{ label: 'x', value: 0 }],
      total: 0,
      format: 'number',
    });
    assert.equal(table.rows[0].cells[1], '0%');
  });
});

describe('chartLabel', () => {
  it('names the kind and the series', () => {
    assert.equal(chartLabel('line', ['Requests']), 'Line chart of Requests');
    assert.equal(chartLabel('bar', ['A', 'B']), 'Bar chart of 2 series: A, B');
  });

  it('leads with the title and counts the series left unnamed', () => {
    const names = Array.from({ length: 11 }, (_, at) => `s${at}`);
    assert.equal(
      chartLabel('area', names, 'Traffic'),
      'Traffic: Area chart of 11 series: s0, s1, s2, s3, s4, s5, s6, s7 and 3 more',
    );
  });

  it('calls slices slices', () => {
    assert.equal(
      chartLabel('donut', ['x', 'y'], undefined, 'slices'),
      'Donut chart of 2 slices: x, y',
    );
  });

  it('copes with no series', () => {
    assert.equal(chartLabel('line', []), 'Line chart');
    assert.equal(chartLabel('mystery', []), 'Chart');
  });
});

describe('visibleSeries', () => {
  it('leaves out series hidden by options and series switched off', () => {
    const all = [
      series('a'),
      { ...series('b'), hidden: true },
      series('c'),
      series('d'),
    ];
    assert.deepEqual(
      visibleSeries(all, new Set(['c'])).map((entry) => entry.key),
      ['a', 'd'],
    );
  });
});
