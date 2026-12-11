import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { carryForward, extendToToday } from '../app/viz/series';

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

  it('leaves non-temporal, empty and unordered data alone', () => {
    const text = [{ x: 'a' }];
    extendToToday(text, 'text', NOW);
    const empty: Array<Record<string, unknown>> = [];
    extendToToday(empty, 'date', NOW);
    const unordered = [{ x: '2026-12-09' }, { x: '2026-12-01' }];
    extendToToday(unordered, 'date', NOW);
    assert.equal(text.length + empty.length + unordered.length, 3);
  });

  it('carries lines and areas to today but leaves bars empty', () => {
    const data: Array<Record<string, unknown>> = [
      { x: '2026-12-08', 's:a': 1, 's:b': 5, 's:c': 7 },
      { x: '2026-12-09', 's:a': 2, 's:b': 6, 's:c': null },
    ];
    const point = extendToToday(data, 'date', NOW)!;
    const entry = (key: string, mark: string) =>
      ({ dataKey: `s:${key}`, mark }) as never;
    carryForward(data, point, [
      entry('a', 'line'),
      entry('b', 'bar'),
      entry('c', 'area'),
    ]);
    assert.deepEqual(data[2], { x: '2026-12-11', 's:a': 2, 's:c': 7 });
  });
});
