/**
 * The shared role audit, against real PostgreSQL roles. Skipped without
 * TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { Client } from 'pg';

import { adminUrl, createTestDatabases, type TestDatabases } from './support';

describe(
  'role audit',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let databases: TestDatabases;
    let audit: typeof import('../lib/db/role-audit');

    const asRole = async <T>(
      role: string,
      password: string,
      work: (client: Client) => Promise<T>,
    ): Promise<T> => {
      const url = new URL(databases.readOnly.jura);
      url.username = role;
      url.password = password;
      const client = new Client({ connectionString: url.toString() });
      await client.connect();
      try {
        return await work(client);
      } finally {
        await client.end();
      }
    };

    before(async () => {
      databases = await createTestDatabases('cairn_ra');
      audit = await import('../lib/db/role-audit');
      const admin = new Client({ connectionString: adminUrl! });
      await admin.connect();
      const database = new URL(databases.readOnly.jura).pathname.slice(1);
      try {
        for (const role of ['cairn_ra_member', 'cairn_ra_column']) {
          await admin.query(`DROP ROLE IF EXISTS ${role}`);
          await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD 'pw'`);
          await admin.query(`GRANT CONNECT ON DATABASE ${database} TO ${role}`);
        }
        // Entered with SET ROLE, never inherited.
        await admin.query(
          'GRANT cairn_ra_ro TO cairn_ra_member WITH INHERIT FALSE',
        );
      } finally {
        await admin.end();
      }
      // A grant on a single column of a table nobody else may read.
      const juraAdmin = new URL(adminUrl!);
      juraAdmin.pathname = new URL(databases.readOnly.jura).pathname;
      const owner = new Client({ connectionString: juraAdmin.toString() });
      await owner.connect();
      try {
        await owner.query(
          'GRANT SELECT (id) ON log_topic_info TO cairn_ra_column',
        );
      } finally {
        await owner.end();
      }
    });

    after(async () => {
      const admin = new Client({ connectionString: adminUrl! });
      await admin.connect();
      for (const role of ['cairn_ra_member', 'cairn_ra_column']) {
        await admin.query(`DROP OWNED BY ${role}`).catch(() => undefined);
        await admin.query(`DROP ROLE IF EXISTS ${role}`).catch(() => undefined);
      }
      await admin.end();
    });

    it('refuses any membership of a confined role, inherited or not', async () => {
      const found = await asRole('cairn_ra_member', 'pw', (client) =>
        audit.rolePrivilegeProblems(client, {
          allowRead: true,
          confined: true,
        }),
      );
      assert.ok(
        found.some((problem) => problem.text === 'belongs to role cairn_ra_ro'),
        JSON.stringify(found),
      );
      const open = await asRole('cairn_ra_member', 'pw', (client) =>
        audit.rolePrivilegeProblems(client, {
          allowRead: true,
          confined: false,
        }),
      );
      assert.ok(
        !open.some((problem) => problem.text.startsWith('belongs to role')),
      );
    });

    it('sees a column grant as a read when reading is not allowed', async () => {
      const strict = await asRole('cairn_ra_column', 'pw', (client) =>
        audit.rolePrivilegeProblems(client, {
          allowRead: false,
          confined: false,
        }),
      );
      assert.ok(
        strict.some(
          (problem) => problem.text === 'can read public.log_topic_info',
        ),
        JSON.stringify(strict),
      );
      const lenient = await asRole('cairn_ra_column', 'pw', (client) =>
        audit.rolePrivilegeProblems(client, {
          allowRead: true,
          confined: false,
        }),
      );
      assert.deepEqual(lenient, []);
    });

    it('marks only plain write grants as waivable', async () => {
      const found = await asRole('cairn_ra_rw', 'rw', (client) =>
        audit.rolePrivilegeProblems(client, {
          allowRead: true,
          confined: false,
        }),
      );
      assert.deepEqual(found, [
        { text: 'can write to public.log', waivable: true },
      ]);
    });

    it('refuses a bad byte limit instead of ignoring it', async () => {
      const { byteLimits } = await import('../lib/query/limits');
      process.env.CAIRN_RESULT_MAX_BYTES = '256MB';
      try {
        assert.throws(() => byteLimits(), /CAIRN_RESULT_MAX_BYTES/);
        process.env.CAIRN_RESULT_MAX_BYTES = '2048';
        assert.equal(byteLimits().result, 2048);
      } finally {
        delete process.env.CAIRN_RESULT_MAX_BYTES;
      }
    });

    it('does not keep the answer of a check cleared while it ran', async () => {
      let release: (value: string) => void = () => undefined;
      const first = audit.cachedCheck(
        'ra:gen',
        60_000,
        () => new Promise<string>((resolve) => (release = resolve)),
      );
      audit.clearCachedChecks('ra:');
      release('stale');
      assert.equal(await first, 'stale');
      assert.equal(
        await audit.cachedCheck('ra:gen', 60_000, () =>
          Promise.resolve('fresh'),
        ),
        'fresh',
      );
      audit.clearCachedChecks('ra:');
    });

    it('does not waive a role it can switch to that reaches past the transaction', async () => {
      const admin = new Client({ connectionString: adminUrl! });
      await admin.connect();
      const database = new URL(databases.readOnly.jura).pathname.slice(1);
      try {
        await admin.query('DROP ROLE IF EXISTS cairn_ra_switcher');
        await admin.query('DROP ROLE IF EXISTS cairn_ra_creator');
        await admin.query('CREATE ROLE cairn_ra_creator NOLOGIN CREATEROLE');
        await admin.query("CREATE ROLE cairn_ra_switcher LOGIN PASSWORD 'pw'");
        await admin.query(
          'GRANT cairn_ra_creator TO cairn_ra_switcher WITH INHERIT FALSE',
        );
        await admin.query(
          `GRANT CONNECT ON DATABASE ${database} TO cairn_ra_switcher`,
        );
        const found = await asRole('cairn_ra_switcher', 'pw', (client) =>
          audit.rolePrivilegeProblems(client, {
            allowRead: true,
            confined: false,
          }),
        );
        assert.deepEqual(found, [
          {
            text: 'can switch to role cairn_ra_creator, which can reach past the read-only transaction',
            waivable: false,
          },
        ]);
      } finally {
        await admin
          .query('DROP OWNED BY cairn_ra_switcher')
          .catch(() => undefined);
        await admin.query('DROP ROLE IF EXISTS cairn_ra_switcher');
        await admin.query('DROP ROLE IF EXISTS cairn_ra_creator');
        await admin.end();
      }
    });

    it('shares one evaluation between callers and forgets a failure', async () => {
      let calls = 0;
      const slow = () =>
        new Promise<number>((resolve) =>
          setTimeout(() => resolve(++calls), 20),
        );
      const [a, b] = await Promise.all([
        audit.cachedCheck('ra:test', 60_000, slow),
        audit.cachedCheck('ra:test', 60_000, slow),
      ]);
      assert.deepEqual([a, b, calls], [1, 1, 1]);
      assert.equal(await audit.cachedCheck('ra:test', 60_000, slow), 1);

      await assert.rejects(
        audit.cachedCheck('ra:fails', 60_000, () =>
          Promise.reject(new Error('no')),
        ),
      );
      assert.equal(
        await audit.cachedCheck('ra:fails', 60_000, () =>
          Promise.resolve('ok'),
        ),
        'ok',
      );
      audit.clearCachedChecks('ra:');
    });
  },
);
