import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { rangeEndDay } from '../lib/viz/range';
import { extendToToday } from '../app/viz/series';

const NOW = new Date('2026-12-11T15:30:00Z');

describe('extendToToday', () => {
  it('adds an empty point for today to a date series that stops earlier', () => {
    const data: Array<Record<string, unknown>> = [
      { x: '2026-12-08', 's:a': 1 },
      { x: '2026-12-09', 's:a': 2 },
    ];
    extendToToday(data, 'date', NOW);
    assert.deepEqual(data[2], { x: '2026-12-11' });
  });

  it('adds now to a timestamp series', () => {
    const data: Array<Record<string, unknown>> = [
      { x: '2026-12-09T10:00:00Z', 's:a': 1 },
    ];
    extendToToday(data, 'timestamptz', NOW);
    assert.equal(data[1].x, NOW.toISOString());
  });

  it('leaves a series that already reaches today', () => {
    const data: Array<Record<string, unknown>> = [
      { x: '2026-12-11', 's:a': 1 },
    ];
    extendToToday(data, 'date', NOW);
    assert.equal(data.length, 1);
  });

  it('ends a date axis on the end of a custom range instead of today', () => {
    const data: Array<Record<string, unknown>> = [
      { x: '2026-12-01', 's:a': 1 },
    ];
    extendToToday(data, 'date', NOW, '2026-12-05');
    assert.deepEqual(data[1], { x: '2026-12-05' });
  });

  it('ends a time axis at the very end of the range end day', () => {
    const data: Array<Record<string, unknown>> = [
      { x: '2026-12-01T10:00:00Z', 's:a': 1 },
    ];
    extendToToday(data, 'timestamptz', NOW, '2026-12-05');
    assert.equal(data[1].x, '2026-12-05T23:59:59.999Z');
  });

  it('keeps today for a range that ends today or later', () => {
    const data: Array<Record<string, unknown>> = [{ x: '2026-12-01' }];
    extendToToday(data, 'date', NOW, '2026-12-11');
    assert.equal(data[1].x, '2026-12-11');
  });

  it('adds nothing when the data already reaches the range end', () => {
    const data: Array<Record<string, unknown>> = [{ x: '2026-12-05' }];
    extendToToday(data, 'date', NOW, '2026-12-05');
    assert.equal(data.length, 1);
  });

  it('reads the end day from the chart steps and variables', () => {
    const steps = [{ op: 'range', var: 'range' }, { op: 'filter' }];
    assert.equal(
      rangeEndDay(steps, { range: '2026-12-01..2026-12-05' }),
      '2026-12-05',
    );
    assert.equal(rangeEndDay(steps, { range: '2026-12-01..' }), undefined);
    assert.equal(rangeEndDay(steps, { range: '7d' }), undefined);
    const sql = 'SELECT 1 WHERE time < {{range.last_day}} + 1';
    const range = '2026-12-01..2026-12-05';
    assert.equal(rangeEndDay([], { range }, sql), '2026-12-05');
    const until = 'SELECT 1 WHERE time < {{ range.end }}';
    assert.equal(rangeEndDay([], { range }, until), '2026-12-05');
    assert.equal(rangeEndDay([], { range: '7d' }, sql), undefined);
    assert.equal(rangeEndDay([], { range }, 'SELECT {{range}}'), undefined);
  });

  it('takes the earliest end across chained range steps', () => {
    const steps = [
      { op: 'range', var: 'range' },
      { op: 'range', var: 'other' },
      { op: 'range', window: '7d' },
    ];
    assert.equal(
      rangeEndDay(steps, {
        range: '2026-12-05..2026-12-09',
        other: '2026-12-01..2026-12-03',
      }),
      '2026-12-03',
    );
    // A preset, a fixed trailing window or `all` end today: they do not move it.
    assert.equal(
      rangeEndDay(steps, { range: '2026-12-05..2026-12-09', other: '30d' }),
      '2026-12-09',
    );
    assert.equal(rangeEndDay(steps, { range: 'all', other: '7d' }), undefined);
    assert.equal(
      rangeEndDay([{ op: 'range', window: '7d' }], {
        range: '2026-12-01..2026-12-02',
      }),
      undefined,
    );
  });

  it('leaves non-temporal, empty and unordered data alone', () => {
    const text = [{ x: 'a' }];
    extendToToday(text, 'text', NOW);
    const empty: Array<Record<string, unknown>> = [];
    extendToToday(empty, 'date', NOW);
    const unordered = [{ x: '2026-12-09' }, { x: '2026-12-01' }];
    extendToToday(unordered, 'date', NOW);
    assert.equal(text.length + empty.length + unordered.length, 3);
  });
});
