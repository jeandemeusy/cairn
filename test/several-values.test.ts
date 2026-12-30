import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { chartAddress } from '../lib/commands';
import { buildSql, type Step } from '../lib/viz/transform';
import {
  joinValues,
  MAX_VALUES,
  normalizeVariableValue,
  splitValues,
} from '../lib/viz/variable-value';
import { parseVariables } from '../lib/viz/variables';
import { adminUrl, createTestDatabases } from './support';

describe('variables that take several values', () => {
  it('reads a list, without blanks and repeats, up to a limit', () => {
    assert.deepEqual(splitValues(' a, b ,,a,c '), ['a', 'b', 'c']);
    assert.deepEqual(splitValues(undefined), []);
    assert.equal(joinValues([]), undefined);
    assert.equal(
      splitValues(Array.from({ length: 99 }, (_, at) => at).join()).length,
      MAX_VALUES,
    );
  });

  it('writes the same choice the same way', () => {
    const variable = { type: 'text', lowercase: true, multiple: true };
    assert.equal(normalizeVariableValue(variable, ' 0xAB , 0xab,0xC'), '0xab,0xc');
    assert.equal(normalizeVariableValue(variable, ' , '), undefined);
    assert.equal(normalizeVariableValue({ type: 'text' }, 'Smith, John'), 'Smith, John');
  });

  it('is an option of text and select variables', () => {
    const parse = (entry: Record<string, unknown>) =>
      parseVariables([{ name: 'x', ...entry }])[0];
    assert.equal(parse({ type: 'text', multiple: true }).multiple, true);
    assert.equal('multiple' in parse({ type: 'text', multiple: false }), false);
    assert.throws(() => parse({ type: 'range', multiple: true }), /only available/);
    assert.throws(() => parse({ type: 'text', multiple: 'yes' }), /boolean/);
    assert.throws(
      () => parse({ type: 'select', multiple: true, options: ['a,b'] }),
      /comma/,
    );
  });

  it('keeps the choices a select offers, else its default', async () => {
    process.env.DATA_SOURCES ??= JSON.stringify([
      { id: 'alpha', label: 'Alpha', databaseUrl: 'postgres://localhost/none' },
    ]);
    const { resolveVariables } = await import('../lib/viz/dashboard-data');
    const variables = parseVariables([
      { name: 'side', type: 'select', options: ['in', 'out', 'both'], default: 'in', multiple: true },
      { name: 'node', type: 'text', multiple: true },
    ]);
    const values = resolveVariables(variables, { side: 'out,nope,in', node: 'a,b' });
    assert.deepEqual(values, { side: 'out,in', node: 'a,b' });
    assert.deepEqual(resolveVariables(variables, { side: 'nope' }), {
      side: 'in',
      node: undefined,
    });
  });

  it('says which they are in the address of a chart on its own', () => {
    const address = chartAddress('https://c', 'id', 'all', { a: '1,2', b: '3', c: undefined }, [], ['a', 'c']);
    assert.deepEqual(new URL(address).searchParams.getAll('several'), ['a']);
  });
});

describe(
  'filters on several values',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let app: typeof import('../lib/db/app');
    before(async () => {
      const databases = await createTestDatabases('cairn_several');
      process.env.APP_DATABASE_URL = databases.appUrl;
      app = await import('../lib/db/app');
    });
    after(async () => {
      if (app) await app.closeAppDb();
    });

    const base = {
      sql: `SELECT * FROM (VALUES ('ann', 1, '\\x01'::bytea), ('bob', 2, '\\x02'), ('cat', 3, '\\x03'), ('a,b', 4, '\\x04')) AS t (name, n, key)`,
      columns: [
        { name: 'name', type: 'text' as const },
        { name: 'n', type: 'integer' as const },
        { name: 'key', type: 'bytes' as const },
      ],
    };
    const kept = async (
      operator: string,
      column: string,
      value: string | undefined,
      several = ['who'],
      optional = false,
    ) => {
      const step = {
        op: 'filter',
        column,
        operator,
        value: { var: 'who' },
        ...(optional ? { optional } : {}),
      } as Step;
      const built = buildSql(base, [step], { who: value }, several);
      const { rows } = await (
        await app.appDb()
      ).query<{ n: number }>(built.sql, built.values);
      return rows.map((row) => row.n).sort();
    };

    it('keeps the rows that match any of them, or none', async () => {
      assert.deepEqual(await kept('=', 'name', 'ann,cat'), [1, 3]);
      assert.deepEqual(await kept('=', 'name', 'ann'), [1]);
      assert.deepEqual(await kept('in', 'n', '2,3'), [2, 3]);
      assert.deepEqual(await kept('!=', 'name', 'ann,cat'), [2, 4]);
      assert.deepEqual(await kept('contains', 'name', 'AN,ob'), [1, 2]);
      assert.deepEqual(await kept('=', 'key', '0x01,0x03'), [1, 3]);
      assert.deepEqual(await kept('contains', 'key', '0x01,03'), [1, 3]);
    });

    it('takes nothing chosen as before', async () => {
      assert.deepEqual(await kept('=', 'name', undefined), []);
      assert.deepEqual(await kept('=', 'name', undefined, ['who'], true), [1, 2, 3, 4]);
    });

    it('leaves a comma alone in a variable of one value', async () => {
      assert.deepEqual(await kept('=', 'name', 'a,b', []), [4]);
      assert.deepEqual(await kept('=', 'name', 'ann,cat', []), []);
    });
  },
);
