import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

import { parseBundle } from '../lib/bundles/format';
import { parseVariables } from '../lib/viz/store';
import {
  MAX_VARIABLE_OPTIONS,
  optionsFromRows,
} from '../lib/viz/variable-options';

describe('query-backed text variables', () => {
  it('keeps a valid source and trims it', () => {
    const [variable] = parseVariables([
      {
        name: 'exit',
        type: 'text',
        source: { query: 'exits', value: ' node ', label: 'name' },
      },
    ]);
    assert.deepEqual(variable.source, {
      query: 'exits',
      value: 'node',
      label: 'name',
    });
    const [bare] = parseVariables([
      { name: 'exit', type: 'text', source: { query: 'exits', value: 'node', label: '' } },
    ]);
    assert.deepEqual(bare.source, { query: 'exits', value: 'node' });
  });

  it('leaves variables without a source as they were', () => {
    const [variable] = parseVariables([{ name: 'exit', type: 'text' }]);
    assert.equal(variable.source, undefined);
  });

  it('rejects a malformed source or one on another type', () => {
    const bad = (source: unknown, type = 'text') =>
      parseVariables([{ name: 'x', type, options: ['a'], source }]);
    assert.throws(() => bad('exits'), /source must be an object/);
    assert.throws(() => bad({ value: 'node' }), /source\.query is required/);
    assert.throws(() => bad({ query: 'exits' }), /source\.value is required/);
    assert.throws(() => bad({ query: 'Not A Slug', value: 'v' }), /query slug/);
    assert.throws(() => bad({ query: 'q', value: 5 }), /short text/);
    assert.throws(() => bad({ query: 'q', value: 'v' }, 'select'), /only available for text/);
  });
});

describe('optionsFromRows', () => {
  const columns = [{ name: 'exit' }, { name: 'node' }];

  it('reads value and label columns, skipping empty and repeated values', () => {
    const result = optionsFromRows(
      columns,
      [
        ['Alpha', '0xaa'],
        ['Alpha again', '0xaa'],
        ['Beta', '0xbb'],
        ['Gamma', null],
        ['', ''],
        ['0xcc', '0xcc'],
      ],
      { value: 'node', label: 'exit' },
    );
    assert.deepEqual(result.options, [
      { value: '0xaa', label: 'Alpha' },
      { value: '0xbb', label: 'Beta' },
      { value: '0xcc' },
    ]);
    assert.equal(result.truncated, false);
  });

  it('works without a label column and with a missing one', () => {
    assert.deepEqual(
      optionsFromRows(columns, [['A', '0x1']], { value: 'node' }).options,
      [{ value: '0x1' }],
    );
    assert.deepEqual(
      optionsFromRows(columns, [['A', '0x1']], { value: 'node', label: 'nope' }).options,
      [{ value: '0x1' }],
    );
    assert.deepEqual(
      optionsFromRows(columns, [['A', '0x1']], { value: 'nope' }).options,
      [],
    );
  });

  it('caps the options and says so', () => {
    const rows = Array.from({ length: MAX_VARIABLE_OPTIONS + 5 }, (_, at) => [`n${at}`, `0x${at}`]);
    const result = optionsFromRows(columns, rows, { value: 'node' });
    assert.equal(result.options.length, MAX_VARIABLE_OPTIONS);
    assert.equal(result.truncated, true);
    assert.equal(result.max, MAX_VARIABLE_OPTIONS);
    const exact = optionsFromRows(columns, rows.slice(0, MAX_VARIABLE_OPTIONS), { value: 'node' });
    assert.equal(exact.truncated, false);
  });
});

describe('bundles with query-backed variables', () => {
  const base = {
    format: 'cairn-bundle',
    version: 1,
    name: 't',
    title: 'T',
    queries: [{ slug: 'exits', title: 'Exits', kind: 'query', sql: 'SELECT 1 AS node', parameters: [] }],
    charts: [],
  };
  const dashboard = (source: unknown) => ({
    slug: 'd',
    title: 'D',
    widgets: [],
    variables: [{ name: 'exit', type: 'text', source }],
  });

  it('accepts a source naming a query of the bundle', () => {
    const bundle = parseBundle({ ...base, dashboards: [dashboard({ query: 'exits', value: 'node' })] });
    assert.deepEqual((bundle.dashboards[0].variables[0] as { source: unknown }).source, {
      query: 'exits',
      value: 'node',
    });
  });

  it('refuses a source naming a query the bundle lacks', () => {
    assert.throws(
      () => parseBundle({ ...base, dashboards: [dashboard({ query: 'other', value: 'node' })] }),
      /does not contain/,
    );
  });

  it('keeps the example bundle valid, with its sources', async () => {
    const bundle = parseBundle(
      JSON.parse(await readFile(new URL('../examples/bundles/gnosis-vpn.json', import.meta.url), 'utf8')),
    );
    const sourced = bundle.dashboards.flatMap((entry) =>
      entry.variables.filter((variable) => (variable as { source?: unknown }).source),
    );
    assert.equal(sourced.length, 3);
    for (const variable of sourced)
      assert.deepEqual(
        parseVariables([variable])[0].source,
        (variable as { source: unknown }).source,
      );
  });
});
