import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  configOf,
  draftOf,
  guessEncoding,
  scopesOf,
  type Draft,
  type Saved,
} from '../app/(studio)/queries/visualization-config';

const saved = (config: Saved['config']): Saved => ({
  id: 'c1',
  title: 'Daily',
  type: 'line',
  config,
  updatedAt: '2026-01-01T00:00:00Z',
});

describe('draftOf', () => {
  it('opens a chart written in SQL in SQL mode', () => {
    const draft = draftOf(
      saved({ steps: [], encoding: {}, options: {}, sql: 'SELECT 1' }),
    );
    assert.equal(draft.mode, 'sql');
    assert.equal(draft.sql, 'SELECT 1');
    assert.equal(draft.id, 'c1');
  });

  it('opens a chart with a builder in builder mode', () => {
    const builder = { measures: [{ fn: 'sum', column: 'n', as: 'total' }] };
    const draft = draftOf(
      saved({ steps: [], encoding: {}, options: {}, builder } as Saved['config']),
    );
    assert.equal(draft.mode, 'builder');
    assert.deepEqual(draft.builder, builder);
  });

  it('opens any other chart in steps mode with defaults for the unused modes', () => {
    const draft = draftOf(saved({ steps: [], encoding: { x: 'day' }, options: {} }));
    assert.equal(draft.mode, 'steps');
    assert.deepEqual(draft.builder, { measures: [{ fn: 'count', as: 'count' }] });
    assert.match(draft.sql, /^SELECT \*\nFROM \{\{result\}\}/);
    assert.deepEqual(draft.encoding, { x: 'day' });
  });
});

describe('configOf', () => {
  const draft: Draft = {
    id: null,
    title: 'T',
    type: 'bar',
    mode: 'steps',
    builder: { measures: [{ fn: 'count', as: 'count' }] },
    steps: [{ op: 'limit', n: 5 }],
    sql: 'SELECT 1',
    encoding: { x: 'a', y: ['b'] },
    options: { legend: true } as Draft['options'],
  };

  it('keeps only the builder in builder mode', () => {
    const config = configOf({ ...draft, mode: 'builder' });
    assert.deepEqual(config.steps, []);
    assert.deepEqual(config.encoding, {});
    assert.deepEqual(config.builder, draft.builder);
    assert.equal(config.sql, undefined);
  });

  it('keeps the SQL, the steps before it and the encoding in SQL mode', () => {
    const config = configOf({ ...draft, mode: 'sql' });
    assert.equal(config.sql, 'SELECT 1');
    assert.deepEqual(config.steps, draft.steps);
    assert.deepEqual(config.encoding, draft.encoding);
    assert.equal(config.builder, undefined);
  });

  it('keeps the steps and the encoding in steps mode', () => {
    const config = configOf(draft);
    assert.deepEqual(config.steps, draft.steps);
    assert.deepEqual(config.encoding, draft.encoding);
    assert.equal(config.sql, undefined);
    assert.equal(config.builder, undefined);
  });
});

describe('scopesOf', () => {
  const base = [
    { name: 'day', type: 'date' },
    { name: 'n', type: 'integer' },
  ];

  it('gives just the base columns when there are no steps', () => {
    const { scopes, errors } = scopesOf(base, []);
    assert.deepEqual(scopes, [base]);
    assert.equal(errors.size, 0);
  });

  it('gives one scope per step and carries the previous one past a failing step', () => {
    const { scopes, errors } = scopesOf(base, [
      { op: 'limit', n: 3 },
      { op: 'sort', by: [{ column: 'missing' }] },
    ]);
    assert.equal(scopes.length, 3);
    assert.deepEqual(scopes[1].map((c) => c.name), ['day', 'n']);
    assert.equal(errors.size, 1);
    assert.ok(errors.has(1));
    assert.deepEqual(scopes[2], scopes[1]);
    assert.doesNotMatch(errors.get(1) ?? '', /^Step \d+/);
  });
});

describe('guessEncoding', () => {
  const columns = [
    { name: 'day', type: 'date' },
    { name: 'network', type: 'text' },
    { name: 'n', type: 'integer' },
    { name: 'm', type: 'float' },
  ];

  it('puts the first non-number column on x and the first number on y', () => {
    assert.deepEqual(guessEncoding('line', columns), { x: 'day', y: ['n'] });
  });

  it('skips the network column for x', () => {
    const encoding = guessEncoding('bar', columns.slice(1));
    assert.deepEqual(encoding, { x: 'network', y: ['n'] });
  });

  it('asks for a single number on a number chart', () => {
    assert.deepEqual(guessEncoding('number', columns), { y: ['n'] });
  });

  it('asks for nothing on a table', () => {
    assert.deepEqual(guessEncoding('table', columns), {});
  });

  it('uses the first, second and last number columns for a heatmap', () => {
    assert.deepEqual(guessEncoding('heatmap', columns), {
      row: 'day',
      x: 'network',
      value: 'm',
    });
  });

  it('copes with no columns at all', () => {
    assert.deepEqual(guessEncoding('line', []), { x: undefined, y: [] });
    assert.deepEqual(guessEncoding('number', []), { y: [] });
    assert.deepEqual(guessEncoding('heatmap', []), {
      row: undefined,
      x: undefined,
      value: undefined,
    });
  });
});
