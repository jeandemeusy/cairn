import 'server-only';

import { randomUUID } from 'node:crypto';

import {
  Pool,
  types as pgTypes,
  type FieldDef,
  type PoolClient,
  type QueryConfig,
} from 'pg';

import { HttpError } from '../api/errors';
import { redact } from '../api/redact';
import {
  cachedCheck,
  clearCachedChecks,
  rolePrivilegeProblems,
  type RoleProblem,
} from '../db/role-audit';
import type { NetworkConfig } from '../networks';
import { columnType, type Column } from './columns';
import { byteLimits } from './limits';
import { offsetOf, type SqlPosition } from './origin';
import type { BindValue } from './params';

/**
 * Runs SQL against a data source, read-only, bounded in time, rows and
 * concurrency. Every query in Cairn — an editor's experiment, a scheduled
 * refresh, a system lookup — goes through `runReadOnly`; there is no second
 * path to a data source for saved queries.
 *
 * Read-only is enforced three times over:
 *
 *  1. The role. Before a network's first query, and every few minutes after,
 *     the role is checked for any write privilege — its own, a role it can
 *     switch to, a predefined role with server access, dblink, a foreign
 *     server, the file functions; a network whose role could write is
 *     refused outright.
 *  2. The transaction. Each run is `BEGIN READ ONLY`, which rejects writes even
 *     if a privilege slipped through.
 *  3. The statement. The query is the body of `DECLARE … CURSOR FOR`, which
 *     only accepts a SELECT or VALUES, and is wrapped as a subquery, where a
 *     data-modifying CTE is a syntax error. It is sent alone through the
 *     extended protocol, which refuses a second statement.
 */

const BATCH_ROWS = 5_000;
// The first batch is small, to learn how wide the rows are before fetching
// thousands of them; later batches are sized to about BATCH_BYTES.
export const FIRST_BATCH_ROWS = 5;
const BATCH_BYTES = 8 * 1024 * 1024;
const ROLE_CHECK_MS = 5 * 60_000;

function settings() {
  const integer = (name: string, fallback: number) => {
    const value = Number.parseInt(process.env[name] ?? '', 10);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    timeoutMs: integer('CAIRN_QUERY_TIMEOUT_MS', 30_000),
    concurrency: integer('CAIRN_QUERY_CONCURRENCY', 3),
    queue: integer('CAIRN_QUERY_QUEUE', 10),
    allowWritableRole: process.env.CAIRN_UNSAFE_ALLOW_WRITABLE_ROLE === '1',
  };
}

const MIB = 1024 * 1024;

/**
 * The most a run may read from the data source (see byteLimits in limits.ts):
 * for a run whose rows are returned, or for one stored batch by batch. Past it
 * the run is aborted.
 */
export function resultByteLimit(stored: boolean): number {
  const limit = byteLimits();
  return stored ? limit.stored : limit.result;
}

/** The rows to fetch next, given the size of the batch just fetched. */
export function nextBatchRows(bytes: number, rows: number): number {
  if (!rows) return BATCH_ROWS;
  return Math.max(
    1,
    Math.min(BATCH_ROWS, Math.floor(BATCH_BYTES / Math.max(1, bytes / rows))),
  );
}

/** An approximate size in bytes of the cells of these rows, once decoded. */
export function estimateBytes(rows: unknown[][]): number {
  let bytes = 0;
  for (const row of rows) {
    for (const cell of row) {
      if (cell === null || cell === undefined) bytes += 1;
      else if (typeof cell === 'string') bytes += cell.length;
      else if (Buffer.isBuffer(cell)) bytes += cell.length;
      else if (typeof cell === 'object' && !(cell instanceof Date))
        bytes += JSON.stringify(cell)?.length ?? 8;
      else bytes += 8;
    }
  }
  return bytes;
}

/** The error for a result past its byte limit. */
export function tooLarge(limit: number, name: string): HttpError {
  return new HttpError(
    413,
    `The result is larger than ${Math.round(limit / MIB)} MiB (${name}). Select fewer columns or rows, or aggregate in the query.`,
  );
}

/**
 * Parsers that keep what JSON cannot hold exactly as text: dates and naive
 * timestamps stay as PostgreSQL printed them rather than becoming a JS Date in
 * the server's local time zone. int8 and numeric are already strings by default.
 */
export const TYPES = {
  getTypeParser(oid: number, format?: 'text' | 'binary') {
    if (oid === 1082 || oid === 1114) return (value: string) => value;
    return format === 'binary'
      ? pgTypes.getTypeParser(oid, 'binary')
      : pgTypes.getTypeParser(oid, 'text');
  },
} as const;

const pools = new Map<string, Pool>();

function poolFor(network: NetworkConfig): Pool {
  let pool = pools.get(network.id);
  if (!pool) {
    pool = new Pool({
      connectionString: network.queryDatabaseUrl,
      // The pool size IS the concurrency limit: a run holds its connection for
      // its whole duration, so at most this many run on one network at once.
      max: settings().concurrency,
      idleTimeoutMillis: 30_000,
      application_name: 'cairn-query',
    });
    // An idle client losing its connection must not crash the process.
    pool.on('error', (error) => {
      console.error(`Query pool for ${network.id}:`, error.message);
    });
    pools.set(network.id, pool);
  }
  return pool;
}

/**
 * A confined role reads one schema and nothing else. Checked on top of the
 * write privileges: the stored fragments sit in the application database, next
 * to its users and sessions.
 */
async function readsOutside(
  client: PoolClient,
  schema: string,
): Promise<string | null> {
  const { rows } = await client.query<{ problem: string }>(
    `SELECT 'can read ' || n.nspname || '.' || c.relname AS problem
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
        AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
        AND n.nspname <> $1
        AND has_any_column_privilege(c.oid, 'SELECT')
      LIMIT 3`,
    [schema],
  );
  return rows.length ? rows.map((row) => row.problem).join('; ') : null;
}

async function inspectRole(
  network: NetworkConfig,
  client: PoolClient,
): Promise<RoleProblem[]> {
  const problems = await rolePrivilegeProblems(client, {
    allowRead: true,
    confined: Boolean(network.confine),
  });
  const outside = network.confine
    ? await readsOutside(client, network.confine)
    : null;
  if (outside) problems.push({ text: outside, waivable: false });
  return problems;
}

async function assertReadOnlyRole(
  network: NetworkConfig,
  client: PoolClient,
): Promise<void> {
  const problems = await cachedCheck(`query:${network.id}`, ROLE_CHECK_MS, () =>
    inspectRole(network, client),
  );
  // The unsafe override is for a data source whose role holds write grants on
  // tables, schemas or the database, never for a role that could read the
  // application's own tables, nor for one that reaches past the read-only
  // transaction (superuser, dblink, foreign servers, the server-file and
  // signalling roles).
  const refused =
    network.confine || !settings().allowWritableRole
      ? problems
      : problems.filter((problem) => !problem.waivable);
  if (refused.length) {
    const found = refused.map((problem) => problem.text).join('; ');
    throw new HttpError(
      503,
      network.confine
        ? `Queries on ${network.label} are disabled: its database role can do more than read them (${found}). It should hold nothing but what the application grants it.`
        : `Queries on ${network.label} are disabled: its database role is not read-only (${found}). Connect with a role that can only SELECT.`,
    );
  }
}

export type RunRequest = {
  network: NetworkConfig;
  text: string;
  values: BindValue[];
  /** Rows beyond this are not fetched; `truncated` says whether any existed. */
  rowLimit: number;
  /** Bytes past which the run is aborted; the server's limit by default. */
  maxBytes?: number;
  timeoutMs?: number;
  /**
   * Receives rows in batches instead of collecting them, so a result of
   * millions of rows never sits in memory whole. Columns arrive with the first
   * call, which may carry zero rows.
   */
  onBatch?: (rows: unknown[][], columns: Column[]) => Promise<void>;
  /**
   * Lists the run among those in progress while it lasts, so it can be seen
   * and cancelled from any replica. Left out for the server's own lookups.
   */
  track?: RunTracking;
  /**
   * Returns the plan instead of the rows, one line per row. `analyze` runs the
   * query to measure it, inside the same read-only transaction and time limit.
   * `json` is the plan as one JSON document in a single row, for reading by
   * code; it never runs the query.
   */
  explain?: 'plan' | 'analyze' | 'json';
  /** Where an offset of `text` is in the SQL as written, for its errors. */
  locate?: (offset: number) => SqlPosition | null;
};

export type RunTracking = {
  kind: 'preview' | 'store' | 'schedule';
  query?: string;
  /** A preview's token, chosen by the page that started it. */
  runKey?: string;
  startedBy?: string;
};

export type RunOutcome = {
  columns: Column[];
  /** Empty when `onBatch` consumed the rows. */
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  durationMs: number;
};

type PgError = Error & {
  code?: string;
  detail?: string;
  hint?: string;
  position?: string;
};

/** Turns a database error into something an editor can act on. */
function explain(
  error: unknown,
  timeoutMs: number,
  place: (position: number) => SqlPosition | null = () => null,
): unknown {
  const pg = error as PgError;
  if (typeof pg?.code !== 'string') return error;
  if (pg.code === '57014') {
    // Someone stopped it, rather than the clock.
    if (/user request/i.test(pg.message)) {
      return new HttpError(409, 'Query cancelled', {
        details: { cancelled: true },
      });
    }
    return new HttpError(
      408,
      `Query stopped after ${Math.round(timeoutMs / 1000)} s, its time limit. Make it lighter, or raise the limit under Run limits.`,
      { details: { timedOut: true } },
    );
  }
  // Classes 08 (connection), 53 (resources), 57 (operator intervention) and
  // 58 (system) are the database's trouble, not the query's.
  if (/^(08|53|57|58)/.test(pg.code)) {
    // The message can name hosts and users: for the log, not the answer.
    console.error(`Database error ${pg.code}:`, redact(pg.message));
    return new HttpError(503, 'Database unavailable; try again shortly');
  }
  const position = pg.position ? place(Number(pg.position)) : null;
  return new HttpError(400, pg.message, {
    details: {
      sqlstate: pg.code,
      ...(position ? { position } : {}),
      ...(pg.detail ? { detail: pg.detail } : {}),
      ...(pg.hint ? { hint: pg.hint } : {}),
    },
  });
}

export async function runReadOnly(request: RunRequest): Promise<RunOutcome> {
  const { network, text, values, rowLimit, onBatch } = request;
  const timeoutMs = request.timeoutMs ?? settings().timeoutMs;
  const pool = poolFor(network);
  if (pool.waitingCount >= settings().queue) {
    throw new HttpError(
      429,
      `Too many queries waiting on ${network.label}; try again shortly`,
      { headers: { 'retry-after': '10' } },
    );
  }

  const started = Date.now();
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (error) {
    console.error(
      `Cannot reach the ${network.id} database:`,
      redact((error as Error).message),
    );
    throw new HttpError(503, `Cannot reach the ${network.label} database`);
  }

  let broken = false;
  // What the statement says before the query's own text.
  let before = '';
  const tracked = request.track
    ? await startTracking(network.id, client, request.track)
    : null;
  try {
    await assertReadOnlyRole(network, client);
    await client.query('BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ');
    // Bounded integers only, so interpolating them is safe; SET takes no binds.
    await client.query(
      `SET LOCAL statement_timeout = ${Math.max(1, timeoutMs)}`,
    );
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(
      `SET LOCAL idle_in_transaction_session_timeout = ${timeoutMs + 10_000}`,
    );
    // Day buckets and ::date casts mean the same thing on every server.
    await client.query("SET LOCAL TimeZone = 'UTC'");

    // The plan of the same wrapped statement a run would fetch from, so
    // only a query can be explained, never anything else.
    if (request.explain) {
      before = `EXPLAIN (${request.explain === 'analyze' ? 'ANALYZE, BUFFERS, ' : ''}FORMAT ${request.explain === 'json' ? 'JSON' : 'TEXT'}) SELECT * FROM (\n`;
      const plan: QueryConfig<BindValue[]> & { queryMode: 'extended' } = {
        text: `${before}${text}\n) AS cairn_query`,
        values,
        queryMode: 'extended',
      };
      const result = await client.query<Record<string, string>>(plan);
      await client.query('COMMIT');
      const rows = result.rows.map((row) => [Object.values(row)[0]]);
      return {
        columns: [{ name: 'QUERY PLAN', type: 'text' }],
        rows,
        rowCount: rows.length,
        truncated: false,
        durationMs: Date.now() - started,
      };
    }

    // `queryMode` is honoured by pg but missing from its type definitions.
    // Extended mode even without values: the simple protocol would accept a
    // second statement.
    before = 'DECLARE cairn_cursor NO SCROLL CURSOR FOR SELECT * FROM (\n';
    const declare: QueryConfig<BindValue[]> & { queryMode: 'extended' } = {
      text: `${before}${text}\n) AS cairn_query`,
      values,
      queryMode: 'extended',
    };
    await client.query(declare);

    let columns: Column[] | null = null;
    const rows: unknown[][] = [];
    let rowCount = 0;
    let truncated = false;
    const maxBytes = request.maxBytes ?? resultByteLimit(Boolean(onBatch));
    let bytes = 0;
    let batchRows = FIRST_BATCH_ROWS;
    for (;;) {
      const remaining = timeoutMs - (Date.now() - started);
      if (remaining <= 0)
        throw Object.assign(new Error('timeout'), { code: '57014' });
      // The budget covers the whole run, not each batch: a query that streams
      // slowly cannot outlive it by being fetched in many small pieces.
      await client.query(`SET LOCAL statement_timeout = ${remaining}`);
      const wanted = Math.min(batchRows, rowLimit + 1 - rowCount);
      const batch = await client.query<unknown[]>({
        text: `FETCH FORWARD ${wanted} FROM cairn_cursor`,
        rowMode: 'array',
        types: TYPES,
      });
      columns ??= batch.fields.map((field: FieldDef) => ({
        name: field.name,
        type: columnType(field.dataTypeID),
      }));
      let fetched = batch.rows;
      if (rowCount + fetched.length > rowLimit) {
        truncated = true;
        fetched = fetched.slice(0, rowLimit - rowCount);
      }
      rowCount += fetched.length;
      const size = estimateBytes(fetched);
      bytes += size;
      if (bytes > maxBytes) {
        throw tooLarge(
          maxBytes,
          onBatch ? 'CAIRN_STORED_RESULT_MAX_BYTES' : 'CAIRN_RESULT_MAX_BYTES',
        );
      }
      if (fetched.length) batchRows = nextBatchRows(size, fetched.length);
      if (onBatch) {
        if (fetched.length || rowCount === 0) {
          // Wrapped so a failure writing the batch elsewhere is not mistaken
          // for an error in the query itself.
          await onBatch(fetched, columns).catch((cause: unknown) => {
            throw new Error('Could not store the result', { cause });
          });
        }
      } else {
        for (const row of fetched) rows.push(row);
      }
      if (truncated || batch.rows.length < wanted) break;
    }
    await client.query('COMMIT');
    return {
      columns: columns ?? [],
      rows,
      rowCount,
      truncated,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {
      broken = true;
    });
    // Counted from the start of the statement around `text`. An error past
    // its end, where the SQL breaks off, is put on its last character.
    throw explain(error, timeoutMs, (position) => {
      if (!request.locate) return null;
      const at = offsetOf(before + text, position) - before.length;
      return request.locate(Math.max(0, Math.min(at, text.length - 1)));
    });
  } finally {
    // A query can leave session state behind that outlives its transaction —
    // a session-level advisory lock, a set_config(…, false). The connection
    // goes back to a shared pool, so it goes back clean, or not at all.
    if (!broken) {
      await client.query('DISCARD ALL').catch(() => {
        broken = true;
      });
    }
    // The row goes before the connection does: once released, another run may
    // be handed this backend, and a cancel by its pid would stop that one.
    if (tracked) await stopTracking(tracked);
    client.release(broken);
  }
}

/** Records a run as in progress; null when the app database is not there. */
async function startTracking(
  network: string,
  client: PoolClient,
  track: RunTracking,
): Promise<string | null> {
  // The backend serving this run: what pg_cancel_backend is given to stop it.
  const pid = (client as PoolClient & { processID?: number }).processID;
  if (!pid || !process.env.APP_DATABASE_URL?.trim()) return null;
  try {
    // This run's identity as the backend reports it: a cancel matches it, so
    // it cannot reach a later run on the same pooled connection. DISCARD ALL
    // puts the pool's own name back when the run ends.
    const token = `cairn-run-${randomUUID()}`;
    await client.query("SELECT set_config('application_name', $1, false)", [
      token,
    ]);
    const { appDb } = await import('../db/app');
    const db = await appDb();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO active_runs (network, pid, kind, query_slug, run_key, started_by, run_token)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        network,
        pid,
        track.kind,
        track.query ?? null,
        track.runKey ?? null,
        track.startedBy ?? null,
        token,
      ],
    );
    return rows[0]?.id ?? null;
  } catch (error) {
    // Not being cancellable is no reason not to run.
    console.error('Could not record a run:', (error as Error).message);
    return null;
  }
}

async function stopTracking(id: string): Promise<void> {
  try {
    const { appDb } = await import('../db/app');
    await (await appDb()).query('DELETE FROM active_runs WHERE id = $1', [id]);
  } catch {
    // Pruned later if it stays behind.
  }
}

/** Closes every query pool. Tests only. */
export async function closeQueryPools(): Promise<void> {
  const all = [...pools.values()];
  pools.clear();
  clearCachedChecks('query:');
  await Promise.all(all.map((pool) => pool.end()));
}
