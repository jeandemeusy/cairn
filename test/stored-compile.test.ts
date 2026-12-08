import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  bind,
  compile,
  type CompileOptions,
  type FragmentSource,
} from '../lib/query/compile';
import { foreignTables } from '../lib/query/scan';
import { incrementalBound } from '../lib/query/fragments';

type Entry = { sql: string; refreshSeconds?: number | null };

function fragments(map: Record<string, Entry>) {
  return async (slug: string): Promise<FragmentSource | null> =>
    slug in map
      ? {
          slug,
          versionId: `v-${slug}`,
          sql: map[slug].sql,
          parameters: [],
          refreshSeconds: map[slug].refreshSeconds ?? null,
        }
      : null;
}

const none = async () => 'text' as const;
const stored =
  (...slugs: string[]): CompileOptions['stored'] =>
  ({ slug }) =>
    slugs.includes(slug)
      ? {
          relation: `fragments.f_${slug.replaceAll('-', '')}_00000000`,
          finishedAt: '2026-12-01T00:00:00.000Z',
        }
      : null;

describe('stored fragments in compile', () => {
  const library = fragments({
    nodes: { sql: 'SELECT address FROM log', refreshSeconds: 3600 },
    events: { sql: 'SELECT 1 AS n FROM {{> nodes}} AS x', refreshSeconds: 600 },
    plain: { sql: 'SELECT 2 AS n' },
    pick: { sql: 'SELECT {{$value = 1}} AS n', refreshSeconds: 3600 },
  });

  it('inlines a scheduled fragment, and lists it as one that could be stored', async () => {
    const compiled = await compile(
      'SELECT * FROM {{> nodes}} AS n',
      [],
      library,
      none,
    );
    assert.match(compiled.text, /SELECT address FROM log/);
    assert.deepEqual(compiled.storable, [
      { slug: 'nodes', versionId: 'v-nodes' },
    ]);
    assert.deepEqual(compiled.stored, []);
  });

  it('reads the stored table where it is given one', async () => {
    const compiled = await compile(
      'SELECT * FROM {{> nodes}} AS n',
      [],
      library,
      none,
      { stored: stored('nodes') },
    );
    assert.equal(
      compiled.text,
      'SELECT * FROM (SELECT * FROM fragments.f_nodes_00000000) AS n',
    );
    assert.deepEqual(compiled.stored, [
      {
        slug: 'nodes',
        versionId: 'v-nodes',
        finishedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
  });

  it('keeps a fragment inlined that nothing has stored yet', async () => {
    const compiled = await compile(
      'SELECT * FROM {{> nodes}} AS n, {{> plain}} AS p',
      [],
      library,
      none,
      { stored: stored('events') },
    );
    assert.match(compiled.text, /SELECT address FROM log/);
    assert.deepEqual(compiled.stored, []);
  });

  it('does not look inside a fragment it reads from storage', async () => {
    const compiled = await compile(
      'SELECT * FROM {{> events}} AS e',
      [],
      library,
      none,
      { stored: stored('events') },
    );
    // `nodes`, which `events` names, is neither inlined nor listed.
    assert.equal(
      compiled.text,
      'SELECT * FROM (SELECT * FROM fragments.f_events_00000000) AS e',
    );
    assert.deepEqual(
      compiled.storable.map((entry) => entry.slug),
      ['events'],
    );
  });

  it('stores one layer at a time when a stored fragment names another', async () => {
    const compiled = await compile(
      'SELECT * FROM {{> events}} AS e',
      [],
      library,
      none,
      {
        stored: stored('nodes'),
      },
    );
    // `events` is inlined, and the `nodes` inside it is read from storage.
    assert.match(
      compiled.text,
      /SELECT 1 AS n FROM \(SELECT \* FROM fragments\.f_nodes_00000000\) AS x/,
    );
    assert.deepEqual(
      compiled.stored.map((entry) => entry.slug),
      ['nodes'],
    );
  });

  it('never stores a fragment that is called with arguments or declares them', async () => {
    const withArgument = await compile(
      'SELECT {{> pick(5)}} AS n, * FROM {{> pick}} AS p',
      [],
      library,
      none,
      { stored: stored('pick') },
    );
    assert.deepEqual(withArgument.storable, []);
    assert.deepEqual(withArgument.stored, []);
  });

  it('leaves an unscheduled fragment alone', async () => {
    const compiled = await compile(
      'SELECT * FROM {{> plain}} AS p',
      [],
      library,
      none,
      {
        stored: stored('plain'),
      },
    );
    assert.deepEqual(compiled.storable, []);
    assert.match(compiled.text, /SELECT 2 AS n/);
  });

  it('is the same statement it always was without a lookup', async () => {
    const compiled = await compile(
      'SELECT * FROM {{> plain}} AS p',
      [],
      library,
      none,
    );
    assert.equal(compiled.text, 'SELECT * FROM (\nSELECT 2 AS n\n) AS p');
    assert.deepEqual(compiled.fragments, [
      { slug: 'plain', versionId: 'v-plain' },
    ]);
  });
});

describe('{{since_block}}', () => {
  it('is a system value of 0 unless a refresh sets it', async () => {
    const compiled = await compile(
      'SELECT * FROM log WHERE block_number >= {{since_block}}',
      [],
      fragments({}),
      none,
    );
    assert.deepEqual(compiled.system, ['since_block']);
    assert.match(compiled.text, /block_number >= \$1::bigint/);
    assert.deepEqual(bind(compiled, {}, { network: 'jura' }).values, [0]);
    assert.deepEqual(
      bind(compiled, {}, { network: 'jura', sinceBlock: 49_680_000 }).values,
      [49_680_000],
    );
  });

  it('cannot be declared as a parameter', async () => {
    const { parseDefinitions } = await import('../lib/query/params');
    assert.throws(
      () => parseDefinitions([{ name: 'since_block', type: 'integer' }]),
      /reserved/,
    );
  });
});

describe('what a stored statement may still read', () => {
  const known = new Set(['log', 'block', 'chain_info', 'account']);

  it('accepts a statement that reads stored tables and its own CTEs only', () => {
    const sql = `WITH node AS MATERIALIZED (SELECT * FROM fragments.f_a_00000000),
      ordered AS (SELECT e.* FROM (SELECT * FROM fragments.f_b_00000000) AS e
                  WHERE e.source IN (SELECT address FROM node))
      SELECT * FROM ordered`;
    assert.deepEqual(foreignTables(sql, known, 'fragments'), []);
  });

  it('names a data source table it still reads', () => {
    assert.deepEqual(
      foreignTables(
        'SELECT * FROM (SELECT * FROM fragments.f_a_00000000) a JOIN chain_info c ON TRUE',
        known,
        'fragments',
      ),
      ['chain_info'],
    );
    assert.deepEqual(
      foreignTables('SELECT * FROM public.log', known, 'fragments'),
      ['public.log'],
    );
  });

  it('does not take a CTE that shares a data source table name for the table', () => {
    assert.deepEqual(
      foreignTables(
        'WITH account AS (SELECT 1 AS n) SELECT * FROM account',
        known,
        'fragments',
      ),
      [],
    );
  });

  it('ignores table names in strings, comments, quoted names and function calls', () => {
    const sql = `SELECT 'from log', "from block" -- from chain_info
      FROM generate_series(1, 3) AS g /* join account */`;
    assert.deepEqual(foreignTables(sql, known, 'fragments'), []);
  });

  it('reads column positions after FROM as nothing', () => {
    assert.deepEqual(
      foreignTables(
        'SELECT SUBSTRING(topics FROM 1 FOR 32), EXTRACT(epoch FROM now())',
        known,
        'fragments',
      ),
      [],
    );
  });
});

describe('incremental refresh bound', () => {
  const base = {
    usesSinceBlock: true,
    watermark: 49_680_000,
    stored: true,
    inputsChanged: false,
    builtAt: new Date('2026-12-08T00:00:00Z'),
    now: Date.parse('2026-12-08T06:00:00Z'),
  };

  it('starts a margin below the highest block stored', () => {
    assert.equal(incrementalBound(base), 49_680_000 - 1_000);
  });

  it('never goes below block 0', () => {
    assert.equal(incrementalBound({ ...base, watermark: 400 }), 0);
  });

  it('refreshes in full when it has nothing to continue from', () => {
    assert.equal(incrementalBound({ ...base, stored: false }), null);
    assert.equal(incrementalBound({ ...base, watermark: null }), null);
    assert.equal(incrementalBound({ ...base, builtAt: null }), null);
  });

  it('refreshes in full when the fragment does not read from a block', () => {
    assert.equal(incrementalBound({ ...base, usesSinceBlock: false }), null);
  });

  it('refreshes in full when its inputs changed', () => {
    assert.equal(incrementalBound({ ...base, inputsChanged: true }), null);
  });

  it('rebuilds in full once the table is a day old', () => {
    assert.equal(
      incrementalBound({ ...base, now: Date.parse('2026-12-09T00:00:01Z') }),
      null,
    );
    assert.notEqual(
      incrementalBound({ ...base, now: Date.parse('2026-12-08T23:59:59Z') }),
      null,
    );
  });
});
