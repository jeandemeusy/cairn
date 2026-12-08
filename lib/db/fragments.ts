import 'server-only';

import { Client } from 'pg';

import { HttpError } from '../api/errors';
import type { NetworkConfig } from '../networks';
import { appDb, transaction } from './app';

/**
 * The connection queries over stored fragments run on.
 *
 * Stored fragments are tables of the application database, which also holds
 * users and sessions, so a saved query must never run there as the app. It runs
 * as the role in APP_FRAGMENTS_DATABASE_URL instead, which is granted SELECT on
 * each stored fragment's table, one by one, and nothing else; the runner
 * refuses the connection if the role can read, or write, anything more.
 *
 * Without the variable nothing changes: scheduled fragments are not stored and
 * the queries that name them inline their SQL as before.
 */

/** The schema stored fragments live in. */
export const FRAGMENTS_SCHEMA = 'fragments';

/** The id a run on the stored fragments is listed under. */
export const FRAGMENTS_SOURCE = 'fragments';

export function fragmentsDatabaseUrl(): string | null {
  return process.env.APP_FRAGMENTS_DATABASE_URL?.trim() || null;
}

export function fragmentsConfigured(): boolean {
  return fragmentsDatabaseUrl() !== null;
}

/** The data source a query over stored fragments runs on. */
export function fragmentsNetwork(): NetworkConfig {
  const url = fragmentsDatabaseUrl();
  if (!url) {
    throw new HttpError(
      503,
      'Stored fragments are off: APP_FRAGMENTS_DATABASE_URL is not set.',
    );
  }
  return {
    id: FRAGMENTS_SOURCE,
    label: 'the stored fragments',
    databaseUrl: url,
    queryDatabaseUrl: url,
    confine: FRAGMENTS_SCHEMA,
  };
}

let known: { url: string; role: Promise<string> } | undefined;

/**
 * The role the fragments connection logs in as, checked to be a role of its
 * own in the application database.
 */
export function fragmentsRole(): Promise<string> {
  const url = fragmentsDatabaseUrl();
  if (!url)
    return Promise.reject(new Error('APP_FRAGMENTS_DATABASE_URL is not set'));
  if (known?.url === url) return known.role;
  const role = (async () => {
    const client = new Client({
      connectionString: url,
      application_name: 'cairn-fragments-check',
      connectionTimeoutMillis: 5_000,
    });
    await client.connect();
    try {
      const { rows } = await client.query<{ role: string; database: string }>(
        'SELECT current_user AS role, current_database() AS database',
      );
      const app = await appDb();
      const { rows: appRows } = await app.query<{
        role: string;
        database: string;
      }>('SELECT current_user AS role, current_database() AS database');
      if (rows[0].role === appRows[0].role) {
        throw new Error(
          'APP_FRAGMENTS_DATABASE_URL logs in as the same role as APP_DATABASE_URL; give it a role of its own',
        );
      }
      if (rows[0].database !== appRows[0].database) {
        throw new Error(
          `APP_FRAGMENTS_DATABASE_URL connects to database ${rows[0].database}, not the app's ${appRows[0].database}`,
        );
      }
      return rows[0].role;
    } finally {
      await client.end().catch(() => undefined);
    }
  })();
  known = { url, role };
  // A failure is not remembered: the next call looks again.
  role.catch(() => {
    if (known?.role === role) known = undefined;
  });
  return role;
}

/**
 * Held while a grant runs. Every grant rewrites the schema's access list, so
 * two at once — refreshes run side by side, and on more than one replica —
 * fail with "tuple concurrently updated"; taking turns avoids it.
 */
const GRANT_LOCK = 0x63_72_6e_66; // 'crnf'

/** Lets the fragments role read one stored table, and only that one. */
export async function grantFragment(table: string): Promise<void> {
  if (!/^f_[0-9a-z]+_[0-9a-f]{8}$/.test(table)) {
    throw new Error(`Not a fragment table name: ${table}`);
  }
  const role = await fragmentsRole();
  await transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [GRANT_LOCK]);
    for (const statement of [
      `GRANT USAGE ON SCHEMA ${FRAGMENTS_SCHEMA} TO %I`,
      `GRANT SELECT ON ${FRAGMENTS_SCHEMA}.${table} TO %I`,
    ]) {
      const { rows } = await client.query<{ sql: string }>(
        'SELECT format($1::text, $2::text) AS sql',
        [statement, role],
      );
      await client.query(rows[0].sql);
    }
  });
}

/** Forgets what was learned about the role. Tests only. */
export function forgetFragmentsRole(): void {
  known = undefined;
}
