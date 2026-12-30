import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatCategory,
  formatCell,
  formatTime,
  timeParts,
} from '../app/viz/format';
import { cartesianTable } from '../app/viz/chart-table';
import { numberFigure } from '../app/viz/kinds/number';
import { finalizeConfig, parseConfig, TIME_FORMATS } from '../lib/viz/config';

const TIME = '2026-12-08T14:57:38.000Z';

describe('time formats', () => {
  it('read a moment in UTC, on a 24-hour clock', () => {
    assert.deepEqual(
      TIME_FORMATS.map((format) => formatTime(TIME, 'timestamptz', format)),
      [
        'Dec 8, 2026',
        'Dec 8, 2026, 14:57',
        'Dec 8, 2026, 14:57:38',
        '14:57',
        'Dec 2026',
        '2026-12-08 14:57:38',
      ],
    );
    assert.equal(
      formatTime('2026-12-08T00:05:00Z', 'timestamptz', 'time'),
      '00:05',
    );
    assert.equal(formatTime('2026-12-08', 'date', 'iso'), '2026-12-08');
  });

  it('are cut at the month and the short numbers, losing nothing', () => {
    const text = 'Dec 8, 2026, 14:57';
    const parts = timeParts(text);
    assert.equal(parts.join(''), text);
    assert.deepEqual(
      parts.filter((_, at) => at % 2),
      ['Dec', '8', '14', '57'],
    );
  });

  it('read a linear axis by its epoch', () => {
    assert.equal(
      formatCategory(Date.parse(TIME), 'timestamptz', 'iso'),
      '2026-12-08 14:57:38',
    );
  });

  it('leave a value that is no time to its default', () => {
    assert.equal(formatTime('infinity', 'timestamptz', 'date'), null);
    assert.equal(formatCell(null, 'timestamptz', 'date'), '—');
    assert.equal(formatCell('hello', 'text', 'date'), 'hello');
  });

  it('never leave a time as raw text for a number format', () => {
    assert.equal(
      formatCell(TIME, 'timestamptz', 'number'),
      formatCategory(TIME, 'timestamptz'),
    );
    assert.equal(formatCell('1234', 'bigint', 'number'), '1,234');
  });

  it('apply to a number tile, its note and a chart read as a table', () => {
    const columns = [
      { name: 'last', type: 'timestamptz' },
      { name: 'first', type: 'date' },
    ];
    const rows = [[TIME, '2026-01-02']];
    assert.deepEqual(
      numberFigure(
        { y: ['last'], note: 'first' },
        { format: 'datetime', formats: { first: 'month' } },
        columns,
        rows,
      ),
      { figure: 'Dec 8, 2026, 14:57', unit: '', note: 'Jan 2026' },
    );
    assert.equal(
      numberFigure({ y: ['last'] }, {}, columns, rows).note,
      '14:57 UTC',
    );
    const table = cartesianTable({
      data: [{ x: TIME }],
      series: [],
      xType: 'timestamptz',
      xFormat: 'date',
      corner: '',
      formatOf: () => undefined,
      percent: false,
    });
    assert.equal(table.rows[0].head, 'Dec 8, 2026');
  });

  it('are stored, from a config or a table’s group, and checked', () => {
    const config = parseConfig({ options: { formats: { time: 'seconds' } } });
    assert.deepEqual(config.options.formats, { time: 'seconds' });
    assert.throws(() =>
      parseConfig({ options: { formats: { time: 'dd/mm' } } }),
    );
    assert.throws(() =>
      parseConfig({ options: { yAxis: { format: 'date' } } }),
    );
    const { builder } = parseConfig({
      builder: {
        groups: [{ column: 'time', unit: 'day', format: 'iso' }],
        measures: [{ fn: 'count', as: 'count' }],
      },
    });
    const built = finalizeConfig('table', {
      steps: [],
      encoding: {},
      options: {},
      builder,
    });
    assert.equal(built.options.formats?.day, 'iso');
  });
});
