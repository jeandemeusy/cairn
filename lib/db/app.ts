import 'server-only';

import { AsyncLocalStorage } from 'node:async_hooks';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';

import { HttpError } from '../api/errors';

/**
 * The application's own database: saved queries, users, sessions, exits and
 * materialized results.
 *
 * Configured with APP_DATABASE_URL. It is deliberately separate from every
 * data source — those are only ever read, through a read-only role, while
 * this one is the only place Cairn writes.
 *
 * Migrations run lazily, once per process, before the first query is handed a
 * pool, and under an advisory lock so two replicas starting together do not
 * apply the same migration twice.
 */

const MIGRATION_LOCK = 0x61_72_72_61; // 'arra'

let pool: Pool | undefined;
let ready: Promise<Pool> | undefined;

function migrationsDirectory(): string {
  return path.join(process.cwd(), 'db', 'migrations');
}

async function migrate(target: Pool): Promise<void> {
  const client = await target.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const applied = new Set(
      (
        await client.query<{ version: string }>(
          'SELECT version FROM schema_migrations',
        )
      ).rows.map((row) => row.version),
    );
    const files = (await readdir(migrationsDirectory()))
      .filter((file) => file.endsWith('.sql'))
      .sort();
    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      if (applied.has(version)) continue;
      const sql = await readFile(
        path.join(migrationsDirectory(), file),
        'utf8',
      );
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (version) VALUES ($1)',
          [version],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(
          `Migration ${version} failed: ${(error as Error).message}`,
          { cause: error },
        );
      }
    }
  } finally {
    await client
      .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK])
      .catch(() => undefined);
    client.release();
  }
}

/**
 * The migrated application database.
 *
 * Throws a 503 when it is not configured, so every route built on it degrades
 * the same way rather than each inventing its own message. A failed migration
 * is not cached: the next call tries again, which is what a database that was
 * briefly unreachable at boot needs.
 */
export function appDb(): Promise<Pool> {
  const ambient = ambientClient.getStore();
  if (ambient) return Promise.resolve(facade(ambient));
  const url = process.env.APP_DATABASE_URL?.trim();
  if (!url) {
    return Promise.reject(
      new HttpError(503, 'Query storage is not configured (APP_DATABASE_URL).'),
    );
  }
  if (!ready) {
    pool ??= new Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
    const target = pool;
    ready = migrate(target).then(
      () => target,
      (error: unknown) => {
        ready = undefined;
        throw error;
      },
    );
  }
  return ready;
}

type Ambient = { client: PoolClient; ended: boolean };

/**
 * The transaction of a running `withAppTransaction`. While one is set, every
 * `appDb()` and `transaction()` call in the same async flow uses its
 * connection, so code written against the pool joins the surrounding
 * transaction.
 */
const ambientClient = new AsyncLocalStorage<Ambient>();
let savepoints = 0;

function ended(): Error {
  return new Error('The transaction has already ended');
}

/**
 * The transaction's client as code outside gets it: `release` does nothing
 * (the transaction releases it), and nothing runs once the transaction has
 * ended, so a stray continuation cannot use a connection that went back to
 * the pool.
 */
function guarded(ambient: Ambient): PoolClient {
  return new Proxy(ambient.client, {
    get: (target, property) => {
      if (property === 'release') return () => undefined;
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (ambient.ended) {
          if (property === 'query') return Promise.reject(ended());
          throw ended();
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

/**
 * What `appDb()` answers inside a `withAppTransaction`: the two Pool methods
 * the code base uses (`query` and `connect`) on the transaction's client.
 * `connect` hands out that same client, which stays open until the
 * transaction ends.
 */
function facade(ambient: Ambient): Pool {
  const shared = guarded(ambient);
  return {
    query: (...args: unknown[]) =>
      (shared.query as (...a: unknown[]) => unknown)(...args),
    connect: () =>
      ambient.ended ? Promise.reject(ended()) : Promise.resolve(shared),
  } as unknown as Pool;
}

/**
 * Runs `work` in one transaction that everything it calls through `appDb()`
 * or `transaction()` joins (the latter as a savepoint), so all of it commits
 * or none of it does. Do not start work on other connections that needs rows
 * this transaction has written: it would wait for the commit.
 */
export async function withAppTransaction<T>(work: () => Promise<T>): Promise<T> {
  const outer = ambientClient.getStore();
  if (outer && !outer.ended) return work();
  const client = await (await appDb()).connect();
  const ambient: Ambient = { client, ended: false };
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    const result = await ambientClient.run(ambient, work);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((failure: unknown) => {
      broken = failure instanceof Error ? failure : new Error(String(failure));
    });
    throw error;
  } finally {
    ambient.ended = true;
    // A connection that could not roll back is destroyed, not reused.
    client.release(broken);
  }
}

/** Runs `work` in one transaction, rolling back on any error. */
export async function transaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const ambient = ambientClient.getStore();
  if (ambient) {
    if (ambient.ended) throw ended();
    const shared = guarded(ambient);
    const name = `cairn_sp_${(savepoints += 1)}`;
    await shared.query(`SAVEPOINT ${name}`);
    try {
      const result = await work(shared);
      await shared.query(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      await shared
        .query(`ROLLBACK TO SAVEPOINT ${name}`)
        .catch(() => undefined);
      throw error;
    }
  }
  const client = await (await appDb()).connect();
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((failure: unknown) => {
      broken = failure instanceof Error ? failure : new Error(String(failure));
    });
    throw error;
  } finally {
    client.release(broken);
  }
}

/** Closes the pool. Tests only: a server keeps it for its whole life. */
export async function closeAppDb(): Promise<void> {
  // The charts pool logs in to this same database; it goes with it.
  const { closeChartsDb } = await import('./charts');
  await closeChartsDb();
  const current = pool;
  pool = undefined;
  ready = undefined;
  await current?.end();
}
