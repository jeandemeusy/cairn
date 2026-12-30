/**
 * How a chart is drawn: the options the editor's panels and series table
 * write, and the series rules the chart and the table share.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { paletteOf } from '../app/chart-theme';
import { defaultColors, ordered, pivot, seriesOf } from '../app/viz/series';
import { finalizeConfig, parseConfig, variablesOf } from '../lib/viz/config';

const palette = paletteOf('editorial');

describe('chart options', () => {
  it('keeps the drawing options and drops what is unset', () => {
    const { options } = parseConfig({
      options: {
        legend: false,
        legendPosition: 'below',
        normalize: true,
        tooltipTotal: null,
        stableColors: true,
        alignZero: true,
        series: {
          upstream: {
            label: ' Paid by clients ',
            color: '#AABBCC',
            mark: 'line',
            axis: 'right',
            dashed: true,
          },
          downstream: { hidden: true, dashed: false },
          empty: { label: '  ' },
        },
        order: ['downstream', 'upstream'],
        yAxis: {
          title: 'GB',
          log: true,
          min: '',
          max: '10',
          format: 'gigabytes',
        },
        xAxis: { reverse: true, brush: false },
        rightAxis: {},
      },
    });
    assert.deepEqual(options, {
      legend: false,
      legendPosition: 'below',
      normalize: true,
      stableColors: true,
      alignZero: true,
      series: {
        upstream: {
          label: 'Paid by clients',
          color: '#aabbcc',
          mark: 'line',
          axis: 'right',
          dashed: true,
        },
        downstream: { hidden: true },
      },
      order: ['downstream', 'upstream'],
      yAxis: { title: 'GB', log: true, max: 10, format: 'gigabytes' },
      xAxis: { reverse: true, brush: false },
    });
  });

  it('keeps a linear x axis', () => {
    const { options } = parseConfig({
      options: { xAxis: { linear: true, brush: false } },
    });
    assert.deepEqual(options.xAxis, { linear: true, brush: false });
  });

  it('refuses what the renderer cannot draw', () => {
    assert.throws(
      () => parseConfig({ options: { legendPosition: 'top' } }),
      /legendPosition/,
    );
    assert.throws(
      () => parseConfig({ options: { series: { a: { color: 'red' } } } }),
      /#rrggbb/,
    );
    assert.throws(
      () => parseConfig({ options: { series: { a: { mark: 'pie' } } } }),
      /mark/,
    );
    assert.throws(
      () => parseConfig({ options: { series: { a: { axis: 'top' } } } }),
      /axis/,
    );
    assert.throws(
      () => parseConfig({ options: { yAxis: { min: 'low' } } }),
      /number/,
    );
    assert.throws(
      () => parseConfig({ options: { yAxis: { format: 'hex' } } }),
      /format/,
    );
  });

  it('keeps the legend position when compiling a chart builder', () => {
    const config = parseConfig({
      options: { legendPosition: 'side' },
      builder: { groups: [{ column: 'day' }], measures: [{ fn: 'count', as: 'n' }] },
    });
    assert.equal(finalizeConfig('bar', config).options.legendPosition, 'side');
  });

  it('keeps per-column table display choices and rejects invalid widths', () => {
    const { options } = parseConfig({
      options: {
        tableColumns: {
          address: {
            text: true,
            monospace: true,
            condensed: true,
            align: 'center',
            width: 180,
            link: '/dashboards/client?client={{address}}',
          },
        },
      },
    });
    assert.deepEqual(options.tableColumns, {
      address: {
        text: true,
        monospace: true,
        condensed: true,
        align: 'center',
        width: 180,
        link: '/dashboards/client?client={{address}}',
      },
    });
    assert.throws(
      () => parseConfig({ options: { tableColumns: { id: { width: 12 } } } }),
      /width/,
    );
  });

  it('keeps the sign colour and bar of a table column, only when on', () => {
    const { options } = parseConfig({
      options: {
        tableColumns: {
          gain: { signColor: true, bar: true },
          loss: { signColor: false, bar: false },
        },
      },
    });
    assert.deepEqual(options.tableColumns, {
      gain: { signColor: true, bar: true },
    });
    // Bundles store the parsed config and parse it again on import.
    assert.deepEqual(
      parseConfig(JSON.parse(JSON.stringify({ options }))).options,
      options,
    );
  });

  it('keeps the parts of a table bar, once each and only beside a bar', () => {
    const { options } = parseConfig({
      options: {
        tableColumns: {
          total: { bar: true, parts: ['open', 'closed', 'open', ''] },
          empty: { bar: true, parts: [] },
          off: { parts: ['open'] },
        },
      },
    });
    assert.deepEqual(options.tableColumns, {
      total: { bar: true, parts: ['open', 'closed'] },
      empty: { bar: true },
    });
    // Bundles store the parsed config and parse it again on import.
    assert.deepEqual(
      parseConfig(JSON.parse(JSON.stringify({ options }))).options,
      options,
    );
  });

  it('rejects malformed or too many bar parts', () => {
    for (const parts of ['open', [1], ['a', 'b', 'c', 'd', 'e', 'f', 'g']])
      assert.throws(
        () =>
          parseConfig({
            options: { tableColumns: { total: { bar: true, parts } } },
          }),
        /tableColumns\.total\.parts/,
      );
  });

  it('rejects malformed table link configuration', () => {
    assert.throws(() => parseConfig({ options: { tableColumns: { id: { link: 42 } } } }), /link/);
  });

  it('survives a builder compiling over the chart', () => {
    const config = finalizeConfig(
      'bar',
      parseConfig({
        builder: {
          groups: [{ column: 'day' }],
          split: { column: 'direction' },
          measures: [{ fn: 'count', as: 'n' }],
        },
        options: {
          series: { upstream: { color: '#123456' } },
          normalize: true,
        },
      }),
    );
    assert.deepEqual(config.options.series, { upstream: { color: '#123456' } });
    assert.equal(config.options.normalize, true);
  });
});

describe('series', () => {
  const columns = [
    { name: 'day', type: 'date' },
    { name: 'direction', type: 'text' },
    { name: 'n', type: 'integer' },
  ];
  const rows = [
    ['2026-10-01', 'upstream', 1],
    ['2026-10-01', 'downstream', 5],
    ['2026-10-02', 'upstream', 2],
  ];
  const encoding = { x: 'day', y: ['n'], series: 'direction' };

  it('orders by total, then by the order the chart names', () => {
    const plain = pivot(columns, rows, encoding, {}, palette, 'bar');
    assert.ok(typeof plain !== 'string');
    assert.deepEqual(
      plain.series.map((entry) => entry.key),
      ['downstream', 'upstream'],
    );
    assert.deepEqual(ordered(['a', 'b', 'c'], ['c', 'gone', 'a']), [
      'c',
      'a',
      'b',
    ]);
  });

  it('applies names, colours, marks, axes, dashes and hiding by key', () => {
    const drawn = seriesOf(
      'bar',
      encoding,
      {
        order: ['upstream'],
        series: {
          upstream: {
            label: 'Clients',
            color: '#010203',
            mark: 'line',
            axis: 'right',
            dashed: true,
          },
          downstream: { hidden: true },
        },
      },
      columns,
      rows,
      palette,
    );
    assert.deepEqual(
      drawn.map(({ key, label, color, picked, mark, axis, dashed, hidden }) => ({
        key,
        label,
        color,
        picked,
        mark,
        axis,
        dashed,
        hidden,
      })),
      [
        {
          key: 'upstream',
          label: 'Clients',
          color: '#010203',
          picked: true,
          mark: 'line',
          axis: 'right',
          dashed: true,
          hidden: false,
        },
        {
          key: 'downstream',
          label: 'downstream',
          color: palette.accent2,
          picked: false,
          mark: 'bar',
          axis: 'left',
          dashed: false,
          hidden: true,
        },
      ],
    );
  });

  it('gives a series the same colour wherever it appears, when asked', () => {
    const one = defaultColors(['relay-a', 'relay-b'], palette, true);
    const other = defaultColors(
      ['relay-z', 'relay-b', 'relay-a'],
      palette,
      true,
    );
    assert.equal(one[0], other[2]);
    assert.equal(one[1], other[1]);
    // By position otherwise: the first series takes the accent.
    assert.equal(defaultColors(['x'], palette, false)[0], palette.accent);
  });

  it('treats a share chart’s labels as its series, largest first', () => {
    const drawn = seriesOf(
      'share',
      { x: 'direction', y: ['n'] },
      { order: ['upstream'] },
      columns,
      rows,
      palette,
    );
    assert.deepEqual(
      drawn.map((entry) => entry.key),
      ['downstream', 'upstream'],
    );
  });

  it('draws a pie from one label and one value, as a share is', () => {
    const { encoding, options } = finalizeConfig(
      'pie',
      parseConfig({
        builder: {
          groups: [{ column: 'direction' }],
          measures: [{ fn: 'count', as: 'n' }],
        },
        options: { donut: true },
      }),
    );
    assert.deepEqual(encoding, { x: 'direction', y: ['n'] });
    assert.equal(options.donut, true);
    assert.deepEqual(
      seriesOf('pie', encoding, options, columns, rows, palette).map(
        (entry) => entry.key,
      ),
      ['downstream', 'upstream'],
    );
  });
});

describe('palettes', () => {
  it('has a dark editorial palette, and keeps neubrutal light', () => {
    assert.notEqual(
      paletteOf('editorial', 'dark').surface,
      paletteOf('editorial').surface,
    );
    assert.equal(paletteOf('editorial', 'light'), paletteOf('editorial'));
    assert.equal(paletteOf('neubrutal', 'dark'), paletteOf('neubrutal'));
  });
});

describe('the variables a chart reads', () => {
  it('finds them in its steps and its SQL', () => {
    assert.deepEqual(
      [
        ...variablesOf(
          parseConfig({
            steps: [
              { op: 'range', column: 'day' },
              {
                op: 'filter',
                column: 'direction',
                operator: '=',
                value: { var: 'direction' },
              },
              {
                op: 'bucket',
                column: 'day',
                unit: 'auto',
                as: 'week',
                var: 'span',
              },
              { op: 'range', column: 'day', window: '31d' },
            ],
          }),
        ),
      ].sort(),
      ['direction', 'range', 'span'],
    );
    assert.deepEqual(
      [
        ...variablesOf(
          parseConfig({ sql: 'SELECT * FROM {{result}} WHERE c = {{client}}' }),
        ),
      ],
      ['client'],
    );
    // A fixed window reads no variable: the chart is the same at every range.
    assert.equal(
      variablesOf(
        parseConfig({ steps: [{ op: 'range', column: 'day', window: '31d' }] }),
      ).size,
      0,
    );
  });
});

describe('cumulative total', () => {
  const day = { name: 'day', type: 'date' };
  const columns = [
    day,
    { name: 'n', type: 'int8' },
    { name: 'm', type: 'int8' },
  ];
  const long = [
    day,
    { name: 'who', type: 'text' },
    { name: 'n', type: 'int8' },
  ];
  const shape = (
    cols: typeof columns,
    rows: unknown[][],
    encoding: Parameters<typeof pivot>[2],
    options: Parameters<typeof pivot>[3],
  ) => {
    const out = pivot(cols, rows, encoding, options, palette, 'bar');
    assert.ok(typeof out !== 'string');
    return out;
  };
  const values = (out: ReturnType<typeof shape>, key: string) => {
    const entry = out.series.find((one) => one.key === key);
    assert.ok(entry, `no series ${key}`);
    return out.data.map((point) => point[entry.dataKey]);
  };

  it('is kept by the config, with a left axis chosen for it', () => {
    const { options } = parseConfig({
      options: {
        cumulative: true,
        series: { 'cumulative:n': { axis: 'left' } },
      },
    });
    assert.deepEqual(options, {
      cumulative: true,
      series: { 'cumulative:n': { axis: 'left' } },
    });
  });

  it('adds a line on the right axis per y column, in date order', () => {
    const out = shape(
      columns,
      [
        ['2026-01-03', '4', 1],
        ['2026-01-02', null, 1],
        ['2026-01-01', '1', 1],
      ],
      { x: 'day', y: ['n', 'm'] },
      { cumulative: true },
    );
    assert.deepEqual(
      out.series.map((entry) => entry.key),
      ['n', 'm', 'cumulative:n', 'cumulative:m'],
    );
    assert.equal(out.series[2].mark, 'line');
    assert.equal(out.series[2].axis, 'right');
    assert.equal(out.series[2].label, 'n (cumulative)');
    assert.deepEqual(values(out, 'cumulative:n'), [5, 1, 1]);
    assert.deepEqual(values(out, 'cumulative:m'), [3, 2, 1]);
  });

  it('adds one line over a whole split, hidden series included', () => {
    const out = shape(
      long,
      [
        ['2026-01-01', 'a', 1],
        ['2026-01-01', 'b', 2],
        ['2026-01-02', 'a', 3],
      ],
      { x: 'day', y: ['n'], series: 'who' },
      { cumulative: true, series: { b: { hidden: true } } },
    );
    assert.equal(out.series.length, 3);
    // The last point only extends the axis to today: the total stops before.
    assert.deepEqual(values(out, 'cumulative:'), [3, 6, undefined]);
  });

  it('keeps the drawn order for categories', () => {
    const out = shape(
      [{ name: 'day', type: 'text' }, ...columns.slice(1)],
      [
        ['z', 5, 0],
        ['a', 2, 0],
      ],
      { x: 'day', y: ['n'] },
      { cumulative: true },
    );
    assert.deepEqual(values(out, 'cumulative:n'), [5, 7]);
  });

  it('takes its style and place, and leaves the other colours alone', () => {
    const rows = [['2026-01-01', 1, 1]];
    const encoding = { x: 'day', y: ['n'] };
    const plain = shape(columns, rows, encoding, {});
    const bare = shape(columns, rows, encoding, { cumulative: true });
    assert.equal(bare.series[1].label, 'Cumulative');
    const out = shape(columns, rows, encoding, {
      cumulative: true,
      order: ['cumulative:n', 'n'],
      series: { 'cumulative:n': { axis: 'left', label: 'So far' } },
    });
    assert.equal(out.series[0].label, 'So far');
    assert.equal(out.series[0].axis, 'left');
    assert.equal(out.series[1].color, plain.series[0].color);
  });

  it('is left out while normalized', () => {
    const out = shape(
      columns,
      [['2026-01-01', 1, 1]],
      { x: 'day', y: ['n'] },
      { cumulative: true, normalize: true },
    );
    assert.equal(out.series.length, 1);
  });
});
