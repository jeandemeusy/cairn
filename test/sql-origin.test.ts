import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HttpError } from '../lib/api/errors';
import { compile, type FragmentSource } from '../lib/query/compile';
import { locate, offsetOf, type SqlPosition } from '../lib/query/origin';
import { parseDefinitions } from '../lib/query/params';

const fragments =
  (map: Record<string, string>) =>
  async (slug: string): Promise<FragmentSource | null> =>
    slug in map
      ? { slug, versionId: `v-${slug}`, sql: map[slug], parameters: [] }
      : null;

/** Where `BAD`, found in the compiled statement, is said to be. */
async function placeOf(
  sql: string,
  map: Record<string, string> = {},
  definitions: unknown[] = [],
) {
  const { text, origins } = await compile(
    sql,
    parseDefinitions(definitions),
    fragments(map),
  );
  assert.ok(text.includes('BAD'), text);
  return locate(origins, sql, text.indexOf('BAD'));
}
const written = (sql: string) => {
  const offset = sql.indexOf('BAD');
  const lines = sql.slice(0, offset).split('\n');
  return { offset, line: lines.length, column: lines.at(-1)!.length + 1 };
};

describe('places in compiled SQL', () => {
  it('counts on through text copied as written', async () => {
    const sql = '\n\n  SELECT 1,\n  BAD\nFROM t;';
    assert.deepEqual(await placeOf(sql), written(sql));
  });

  it('is not moved by parameters, fragments and event topics before it', async () => {
    const sql = `SELECT {{days}}, {{days}}, {{> one}},
  event_topic('Transfer(address,address,uint256)'), 'x', {{days}}
FROM t WHERE BAD = event_topic('Transfer(address,address,uint256)')`;
    assert.deepEqual(
      await placeOf(sql, { one: 'SELECT 1\nFROM a\nWHERE b' }, [
        { name: 'days', type: 'integer', default: 7 },
      ]),
      written(sql),
    );
  });

  it('names the innermost fragment and where the query names the outer one', async () => {
    const sql = 'SELECT *\nFROM {{> outer}} AS o';
    assert.deepEqual(
      await placeOf(sql, {
        outer: 'SELECT * FROM\n\n{{> inner}} AS i',
        inner: '  SELECT 1\n  WHERE BAD',
      }),
      {
        line: 2,
        column: 6,
        offset: 14,
        fragment: { slug: 'inner', line: 2 },
      },
    );
  });

  it('comes back to the query after a fragment', async () => {
    const sql = 'SELECT {{> f}} AS a,\n  BAD';
    assert.deepEqual(await placeOf(sql, { f: '1 +\n1' }), written(sql));
  });

  it('puts a wrong argument where the fragment is called', async () => {
    const place = await placeOf('SELECT\n {{> f(BAD)}}', { f: '{{$x}} + 1' });
    assert.equal(place?.line, 2);
    assert.deepEqual(place?.fragment, { slug: 'f', line: 1 });
  });

  it('knows an expression run on its own is wrapped', async () => {
    const sql = '1 +\n BAD';
    assert.deepEqual(await placeOf(sql), written(sql));
  });

  it('counts characters as the database does', () => {
    assert.equal(offsetOf('a😀b', 3), 3);
    assert.equal(offsetOf('abc', 2), 1);
    assert.equal(offsetOf('abc', 99), 3);
  });
});

describe('places of template errors', () => {
  const placeOfError = async (
    sql: string,
    map: Record<string, string> = {},
  ): Promise<SqlPosition> => {
    try {
      await compile(sql, [], fragments(map));
    } catch (error) {
      assert.ok(error instanceof HttpError);
      return error.details?.position as SqlPosition;
    }
    return assert.fail('compiled');
  };

  it('says where a placeholder, separator or parameter is wrong', async () => {
    for (const [sql, line, column] of [
      ['SELECT\n {{Not One}}', 2, 2],
      ['SELECT 1\nFROM {{> missing}} AS m', 2, 6],
      ['SELECT\n\n {{oops', 3, 2],
      ['SELECT 1;\nSELECT 2', 2, 1],
      ['SELECT\n$1', 2, 1],
      ['SELECT 1,\n  {{undeclared}}', 2, 3],
    ] as const) {
      const place = await placeOfError(sql);
      assert.deepEqual([place.line, place.column], [line, column], sql);
      assert.equal(place.fragment, undefined);
    }
  });

  it('says it through the fragments in between', async () => {
    for (const inner of ['SELECT\n {{undeclared}}', 'SELECT\n {{> missing}}']) {
      const place = await placeOfError('SELECT *\nFROM {{> outer}} AS o', {
        outer: 'SELECT * FROM\n\n\n{{> inner}} AS i',
        inner,
      });
      assert.deepEqual([place.line, place.column], [2, 6]);
      assert.deepEqual(place.fragment, { slug: 'inner', line: 2 });
    }
  });
});
