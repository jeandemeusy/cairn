/**
 * The fragments that come with Cairn: usable with nothing saved, given way to a
 * saved one of the same name, and never written to. Needs
 * TEST_ADMIN_DATABASE_URL, except for the first test.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { BUILTIN_FRAGMENTS } from '../lib/query/builtin';
import { compile } from '../lib/query/compile';
import { builtinSource } from './builtin-source';
import {
  adminUrl,
  context,
  cookieFrom,
  createTestDatabases,
  request,
} from './support';

const PASSWORD = 'correct horse battery staple';

type Json = Record<string, any>; // oxlint-disable-line typescript/no-explicit-any -- test responses

it('compiles every built-in fragment, on its own and in a query', async () => {
  for (const { slug, sql } of BUILTIN_FRAGMENTS) {
    await compile(sql, [], async (name) => builtinSource(name));
    const { fragments } = await compile(
      slug === 'event-logs'
        ? "SELECT * FROM {{> event-logs(ARRAY['\\x01'::bytea])}} AS e"
        : `SELECT {{> ${slug}}} AS value`,
      [],
      async (name) => builtinSource(name),
    );
    assert.deepEqual(
      fragments.map((entry) => entry.slug),
      [slug],
    );
  }
});

describe(
  'built-in fragments',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let lib: {
      app: typeof import('../lib/db/app');
      runner: typeof import('../lib/query/runner');
      lineage: typeof import('../lib/query/lineage');
    };
    let routes: {
      queries: typeof import('../app/api/v1/queries/route');
      query: typeof import('../app/api/v1/queries/[slug]/route');
      versions: typeof import('../app/api/v1/queries/[slug]/versions/route');
      fork: typeof import('../app/api/v1/queries/[slug]/fork/route');
      run: typeof import('../app/api/v1/queries/[slug]/run/route');
      tests: typeof import('../app/api/v1/queries/[slug]/tests/route');
      bundles: typeof import('../app/api/v1/bundles/route');
      preview: typeof import('../app/api/v1/bundles/preview/route');
    };
    let cookie: string | undefined;

    const send = (method: string, body?: unknown) =>
      request(method, '/api/v1/queries', { cookie, body });
    const at = (slug: string) => context({ slug });
    const list = async (path = '/api/v1/queries', signedIn = true) => {
      const response = await routes.queries.GET(
        request('GET', path, { cookie: signedIn ? cookie : undefined }),
        undefined,
      );
      return ((await response.json()) as Json).queries as Json[];
    };
    const get = async (slug: string) => {
      const response = await routes.query.GET(send('GET'), at(slug));
      assert.equal(response.status, 200);
      return ((await response.json()) as Json).query as Json;
    };
    const create = async (body: Json) => {
      const response = await routes.queries.POST(send('POST', body), undefined);
      assert.equal(response.status, 201, await response.clone().text());
    };
    /** The one value a saved query of kind fragment or an ad-hoc one gives. */
    const value = async (slug: string) => {
      const response = await routes.run.POST(
        send('POST', { network: 'jura' }),
        at(slug),
      );
      assert.equal(response.status, 200, await response.clone().text());
      return ((await response.json()) as Json).preview.rows[0][0];
    };
    const install = async (bundle: Json) => {
      const shown = await routes.preview.POST(
        send('POST', { bundle }),
        undefined,
      );
      assert.equal(shown.status, 200, await shown.clone().text());
      const { plan } = (await shown.json()) as Json;
      const done = await routes.bundles.POST(
        send('POST', { bundle, digest: plan.digest }),
        undefined,
      );
      assert.equal(done.status, 200, await done.clone().text());
      return plan as Json;
    };

    before(async () => {
      const databases = await createTestDatabases('cairn_builtin');
      const password = await import('../lib/auth/password');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await password.hashPassword(PASSWORD);
      lib = {
        app: await import('../lib/db/app'),
        runner: await import('../lib/query/runner'),
        lineage: await import('../lib/query/lineage'),
      };
      routes = {
        queries: await import('../app/api/v1/queries/route'),
        query: await import('../app/api/v1/queries/[slug]/route'),
        versions: await import('../app/api/v1/queries/[slug]/versions/route'),
        fork: await import('../app/api/v1/queries/[slug]/fork/route'),
        run: await import('../app/api/v1/queries/[slug]/run/route'),
        tests: await import('../app/api/v1/queries/[slug]/tests/route'),
        bundles: await import('../app/api/v1/bundles/route'),
        preview: await import('../app/api/v1/bundles/preview/route'),
      };
      const login = await import('../app/api/v1/auth/login/route');
      cookie = cookieFrom(
        await login.POST(
          request('POST', '/api/v1/auth/login', {
            body: { password: PASSWORD },
          }),
          undefined,
        ),
      );
    });
    after(async () => {
      await lib?.runner.closeQueryPools();
      await lib?.app.closeAppDb();
    });

    it('lists them with nothing saved, to those who see private content', async () => {
      const slugs = BUILTIN_FRAGMENTS.map((entry) => entry.slug).sort();
      const fragments = await list('/api/v1/queries?kind=fragment');
      assert.deepEqual(fragments.map((entry) => entry.slug).sort(), slugs);
      const hex = fragments.find((entry) => entry.slug === 'hex')!;
      assert.equal(hex.builtin, true);
      assert.deepEqual(hex.arguments, ['value']);
      assert.equal(hex.expression, true);
      assert.deepEqual(await list('/api/v1/queries?kind=query'), []);
      assert.deepEqual(await list('/api/v1/queries', false), []);
      // Nothing reads them yet, so lineage has nothing to say.
      assert.deepEqual((await lib.lineage.lineage('member')).nodes, []);
    });

    it('decodes what events hold', async () => {
      const word = (hex: string) => hex.padStart(64, '0');
      const address = 'ab'.repeat(20);
      const topics = `decode('${'cc'.repeat(32)}${word(address)}${word('2a')}', 'hex')`;
      const text = Buffer.from('/ip4/192.0.2.1/tcp/909');
      // (address, uint256, bool, string)
      const words = [word(address), 'ff'.repeat(32), word('1'), word('80')];
      const data = `decode('${[...words, word(text.length.toString(16)), text.toString('hex').padEnd(64, '0')].join('')}', 'hex')`;
      const max = BigInt(`0x${'ff'.repeat(32)}`).toString();
      const cases: Array<[string, unknown]> = [
        ["{{> hex('\\x00ff'::bytea)}}", '0x00ff'],
        ["encode({{> from-hex('0xAB01')}}, 'hex')", 'ab01'],
        ["encode({{> from-hex('ab01')}}, 'hex')", 'ab01'],
        ["encode({{> zero-address}}, 'hex')", '00'.repeat(20)],
        ["{{> uint56('\\x'::bytea)}}::text", '0'],
        ["{{> uint56('\\xffffffffffffff'::bytea)}}::text", '72057594037927935'],
        ["{{> uint256(''::bytea)}}::text", '0'],
        ["{{> uint256('\\x11'::bytea)}}::text", '17'],
        ["{{> uint256(NULL::bytea)}}::text", null],
        [`{{> uint256(decode('${'80'.repeat(32)}', 'hex'))}}::text`, BigInt(`0x${'80'.repeat(32)}`).toString()],
        [`{{> int256(decode('${'ff'.repeat(31)}fb', 'hex'))}}::text`, '-5'],
        [`{{> int256(decode('${word('05')}', 'hex'))}}::text`, '5'],
        ["{{> token-amount('\\x0de0b6b3a7640001'::bytea)}}::text", '1.000000000000000001'],
        ["{{> token-amount('\\x0f4241'::bytea, 6)}}::text", '1.000001'],
        ["{{> token-amount('\\x05'::bytea, 0)}}::text", '5'],
        [`encode({{> topic(${topics}, 1)}}, 'hex')`, word(address)],
        [`encode({{> topic-address(${topics}, 1)}}, 'hex')`, address],
        [`{{> topic-uint(${topics}, 2)}}::text`, '42'],
        [`encode({{> data-word(${data}, 2)}}, 'hex')`, word('1')],
        [`encode({{> data-address(${data}, 0)}}, 'hex')`, address],
        [`{{> data-uint(${data}, 1)}}::text`, max],
        [`{{> data-bool(${data}, 2)}}`, true],
        [`{{> data-bool(${data}, 3)}}`, false],
        [`encode({{> data-bytes(${data}, 3)}}, 'escape')`, text.toString()],
        [`encode({{> data-bytes(SUBSTRING(${data} FROM 1 FOR 164), 3)}}, 'escape')`, '/ip4'],
        // A word that is no offset at all points past the end.
        [`OCTET_LENGTH({{> data-bytes(${data}, 1)}})`, 0],
      ];
      const db = await lib.app.appDb();
      for (const [expression, expected] of cases) {
        const { text: sql } = await compile(
          `SELECT ${expression} AS value`,
          [],
          async (slug) => builtinSource(slug),
        );
        const { rows } = await db.query(sql);
        assert.equal(rows[0].value, expected, expression);
      }
    });

    it('opens and runs one, and refuses to change it', async () => {
      const hex = await get('hex');
      assert.equal(hex.builtin, true);
      assert.equal(await value('hex'), '0x00ff');
      const saved = await routes.versions.POST(
        send('POST', { sql: "'changed'" }),
        at('hex'),
      );
      assert.equal(saved.status, 404);
      const patched = await routes.query.PATCH(
        send('PATCH', { title: 'Changed' }),
        at('hex'),
      );
      assert.equal(patched.status, 404);
      assert.equal(
        (await routes.query.DELETE(send('DELETE'), at('hex'))).status,
        404,
      );
      assert.equal(
        (await routes.tests.GET(send('GET'), at('hex'))).status,
        404,
      );
      assert.equal((await get('hex')).title, hex.title);
    });

    it('forks one into a copy to change', async () => {
      const response = await routes.fork.POST(
        send('POST', { slug: 'my-hex' }),
        at('hex'),
      );
      assert.equal(response.status, 201, await response.clone().text());
      const copy = await get('my-hex');
      assert.equal(copy.builtin, undefined);
      assert.equal(copy.current.sql, (await get('hex')).current.sql);
    });

    it('gives way to a saved fragment of its name, until that is archived', async () => {
      await create({
        slug: 'hex',
        title: 'My hex',
        kind: 'fragment',
        sql: "'mine'",
      });
      await create({
        slug: 'reads-hex',
        title: 'Reads hex',
        kind: 'fragment',
        sql: 'SELECT {{> hex}} AS value',
      });
      assert.equal((await get('hex')).title, 'My hex');
      assert.equal(await value('reads-hex'), 'mine');
      const named = async (path?: string) =>
        (await list(path)).filter((entry) => entry.slug === 'hex');
      assert.deepEqual(
        (await named()).map((entry) => entry.builtin),
        [undefined],
      );
      assert.equal(
        (await routes.query.DELETE(send('DELETE'), at('hex'))).status,
        200,
      );
      assert.equal((await get('hex')).builtin, true);
      const history = await routes.versions.GET(send('GET'), at('hex'));
      assert.deepEqual(((await history.json()) as Json).versions, []);
      assert.equal(await value('reads-hex'), '0x00ff');
      assert.deepEqual(
        (await named('/api/v1/queries?archived=1')).map((entry) => entry.builtin),
        [true],
      );
      const lineage = await lib.lineage.lineage('member');
      assert.ok(
        lineage.edges.some(
          ({ from, to }) =>
            from === 'fragment:hex' && to === 'fragment:reads-hex',
        ),
      );
    });

    it('takes over from a copy a bundle no longer brings, unless it was edited', async () => {
      const fragment = (slug: string) => ({
        slug,
        title: slug,
        kind: 'fragment',
        description: '',
        sql: "'bundled'",
        parameters: [],
      });
      const shown = {
        slug: 'shown',
        title: 'Shown',
        kind: 'query',
        description: '',
        sql: 'SELECT 1 AS n',
        parameters: [],
      };
      const bundle = {
        format: 'cairn-bundle',
        version: 1,
        name: 'copies',
        title: 'Copies',
        description: '',
        lists: [],
        queries: [shown, fragment('short-hex'), fragment('uint56'), fragment('own')],
        charts: [
          { key: 'copies/n', query: 'shown', title: 'N', type: 'table', config: {} },
        ],
        dashboards: [
          {
            slug: 'copies',
            title: 'Copies',
            widgets: [
              { kind: 'visualization', chart: 'copies/n', width: 6, height: 200 },
            ],
          },
        ],
      };
      await install(bundle);
      const edited = await routes.versions.POST(
        send('POST', { sql: "'edited'" }),
        at('uint56'),
      );
      assert.equal(edited.status, 201);
      await create({
        slug: 'reads-copies',
        title: 'Reads copies',
        kind: 'fragment',
        sql: 'SELECT {{> short-hex}} AS a, {{> uint56}} AS b, {{> own}} AS c',
      });
      const plan = await install({ ...bundle, queries: [shown] });
      const acted = (action: string) =>
        (plan.items as Json[])
          .filter((item) => item.action === action)
          .map((item) => item.name)
          .sort();
      assert.deepEqual(acted('archive'), ['short-hex']);
      assert.deepEqual(acted('keep'), ['own', 'uint56']);
      assert.equal((await get('short-hex')).builtin, true);
      assert.equal(await value('reads-copies'), '0x00ff…00ff');
      assert.equal(await value('uint56'), 'edited');
    });
  },
);
