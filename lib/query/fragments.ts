import 'server-only';

import { randomBytes } from 'node:crypto';

import { HttpError, badRequest } from '../api/errors';
import { appDb, transaction } from '../db/app';
import {
  FRAGMENTS_SCHEMA,
  fragmentsConfigured,
  grantFragment,
} from '../db/fragments';
import type { NetworkConfig } from '../networks';
import {
  STORAGE_TYPE,
  storageNames,
  toStoredValue,
  type Column,
} from './columns';
import { bind, compile, fragmentArguments } from './compile';
import { inputsFingerprint, parameterKey } from './execute';
import { rowLimitFor, timeoutFor } from './limits';
import { listInputs, listResolver } from './lists';
import { claimResult, quote, recordFailure, type RunTrigger } from './results';
import { runReadOnly } from './runner';
import { isRelation } from './scan';
import { fragmentResolver, type QueryRecord } from './store';

/**
 * Stored fragments.
 *
 * A fragment with a refresh interval is computed on its own schedule and kept
 * in a table of the `fragments` schema, one per data source. The queries that
 * name it read that table (stored.ts) instead of computing it again, so a
 * fragment shared by several queries is paid for once.
 *
 * A refresh builds a new table and points the result row at it in one
 * transaction, as stored results do, so a reader sees the old rows or the new
 * ones; a failed refresh leaves the old rows serving.
 *
 * A fragment that reads the whole history every time can instead refresh
 * incrementally. It opts in by exposing a `block_number` column and using
 * `{{since_block}}`, the block to read from, to leave older rows out. A
 * refresh then deletes the stored rows from a margin below the highest block
 * stored — the margin a reorganization or a late block header can still
 * change — and inserts what the fragment returns from there on. That is
 * correct only if a row below the margin does not depend on rows after it; a
 * table is therefore rebuilt in full when its SQL or lists change, and at
 * least once a day, which repairs a row that did.
 */

/** The column an incremental fragment must expose. */
export const CURSOR_COLUMN = 'block_number';

const NAME = /^[fs]_[0-9a-z]+_[0-9a-f]{8}$/;

function integer(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Blocks below the highest stored that a refresh reads again. */
export function reorgMargin(): number {
  return integer('CAIRN_FRAGMENT_REORG_BLOCKS', 1_000);
}

/** The longest a table is refreshed incrementally before a full rebuild. */
export function rebuildMs(): number {
  return integer('CAIRN_FRAGMENT_REBUILD_SECONDS', 86_400) * 1_000;
}

function newName(prefix: 'f' | 's'): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

function qualified(table: string): string {
  if (!NAME.test(table)) throw new Error(`Not a fragment table name: ${table}`);
  return `${FRAGMENTS_SCHEMA}.${quote(table)}`;
}

/**
 * Where an incremental refresh starts, or null when this one must be in full:
 * nothing stored yet, the SQL or lists changed, the table is due for its
 * rebuild, or the fragment does not read from a block.
 */
export function incrementalBound(options: {
  usesSinceBlock: boolean;
  watermark: number | null;
  stored: boolean;
  inputsChanged: boolean;
  builtAt: Date | null;
  now: number;
}): number | null {
  if (
    !options.usesSinceBlock ||
    !options.stored ||
    options.inputsChanged ||
    options.watermark === null ||
    !options.builtAt ||
    options.now - options.builtAt.getTime() >= rebuildMs()
  ) {
    return null;
  }
  return Math.max(0, options.watermark - reorgMargin());
}

type Current = {
  table_name: string | null;
  columns: Column[] | null;
  watermark: string | null;
  built_at: Date | null;
  inputs_hash: string | null;
};

export type StoredRun = {
  rowCount: number;
  incremental: boolean;
  durationMs: number;
};

const sameShape = (a: Column[], b: Column[]) =>
  JSON.stringify(a.map((column) => [column.name, column.type])) ===
  JSON.stringify(b.map((column) => [column.name, column.type]));

/** Refreshes the stored rows of a scheduled fragment on one data source. */
export async function refreshFragment(options: {
  query: QueryRecord;
  network: NetworkConfig;
  trigger: RunTrigger;
  startedBy?: string;
  /** Rebuild the whole table, ignoring the watermark and the stored rows. */
  full?: boolean;
}): Promise<StoredRun> {
  const { query, network, trigger } = options;
  const version = query.current;
  if (!fragmentsConfigured()) {
    throw badRequest(
      'Stored fragments are off: APP_FRAGMENTS_DATABASE_URL is not set',
    );
  }
  if (query.kind !== 'fragment' || query.refreshSeconds === null || !version) {
    throw badRequest('Only a fragment with a refresh interval is stored');
  }
  if (version.parameters.length || fragmentArguments(version.sql).length) {
    throw badRequest('A stored fragment takes no parameters or arguments');
  }
  if (!isRelation(version.sql)) {
    throw badRequest('A stored fragment must be a query, not an expression');
  }
  // Always from the data source: what it reads of another stored fragment is
  // inlined, so a refresh never depends on the order the fragments ran in.
  const compiled = await compile(
    version.sql,
    version.parameters,
    fragmentResolver(),
    listResolver(),
  );

  const lists = await listInputs(compiled.lists, network.id);
  const inputsHash = await inputsFingerprint(compiled, network, lists);
  const key = parameterKey(compiled, {});

  const resultId = await claimResult({
    versionId: version.id,
    network: network.id,
    parametersHash: key.hash,
    parameters: key.values,
    trigger,
    inputsHash,
  });
  if (!resultId) {
    throw new HttpError(409, 'This fragment is already being stored');
  }

  const db = await appDb();
  const created: string[] = [];
  try {
    const { rows } = await db.query<Current>(
      `SELECT table_name, columns, watermark, built_at, inputs_hash
       FROM query_results WHERE id = $1`,
      [resultId],
    );
    const current = rows[0];
    const usesSinceBlock = compiled.system.includes('since_block');
    const bound = options.full
      ? null
      : incrementalBound({
          usesSinceBlock,
          watermark:
            current.watermark === null ? null : Number(current.watermark),
          stored: Boolean(current.table_name && current.columns),
          inputsChanged: current.inputs_hash !== inputsHash,
          builtAt: current.built_at,
          now: Date.now(),
        });

    const read = async (
      since: number | null,
      into: string,
    ): Promise<{ columns: Column[]; rowCount: number; durationMs: number }> => {
      const { values } = bind(
        compiled,
        {},
        {
          network: network.id,
          sinceBlock: since ?? 0,
          lists: lists.values,
          listLabels: lists.labels,
        },
      );
      let text = compiled.text;
      if (since !== null) {
        // Whatever the fragment does with `since_block`, a stored row below
        // the bound is never replaced, so the stored rows stay what a full
        // read would give from there on.
        const slot =
          compiled.slots.findIndex(
            (entry) => entry.kind === 'system' && entry.name === 'since_block',
          ) + 1;
        text = `SELECT * FROM (\n${text}\n) AS cairn_fragment WHERE ${quote(CURSOR_COLUMN)} >= $${slot}::bigint`;
      }
      let columns: Column[] = [];
      let made = false;
      const limit = rowLimitFor(query.rowLimit);
      const outcome = await runReadOnly({
        network,
        text,
        values,
        rowLimit: limit,
        timeoutMs: timeoutFor('store', query.timeoutSeconds),
        track: {
          kind: trigger === 'schedule' ? 'schedule' : 'store',
          query: query.slug,
          startedBy: options.startedBy,
        },
        onBatch: async (batch, fields) => {
          if (!made) {
            if (!fields.length)
              throw badRequest('The fragment returns no columns');
            const names = storageNames(fields.map((field) => field.name));
            columns = fields.map((field, index) => ({
              ...field,
              column: names[index],
            }));
            await db.query(
              `CREATE TABLE ${qualified(into)} (
                 ${columns
                   .map(
                     (column) =>
                       `${quote(column.column ?? '')} ${STORAGE_TYPE[column.type]}`,
                   )
                   .join(',\n')}
               )`,
            );
            created.push(into);
            made = true;
          }
          if (!batch.length) return;
          const casts = columns.map(
            (column, index) => `$${index + 1}::${STORAGE_TYPE[column.type]}[]`,
          );
          await db.query(
            `INSERT INTO ${qualified(into)}
               (${columns.map((column) => quote(column.column ?? '')).join(', ')})
             SELECT * FROM unnest(${casts.join(', ')})`,
            columns.map((column, index) =>
              batch.map((row) => toStoredValue(row[index], column.type)),
            ),
          );
        },
      });
      // A partial table would be served as if it were the fragment.
      if (outcome.truncated) {
        throw badRequest(
          `The fragment has more than ${limit} rows; raise its row limit`,
        );
      }
      return {
        columns,
        rowCount: outcome.rowCount,
        durationMs: outcome.durationMs,
      };
    };

    const cursor = (columns: Column[]) =>
      columns.find((column) => column.name === CURSOR_COLUMN)?.column ?? null;

    // Incremental: the new rows go to a staging table, and one transaction
    // swaps them in for the stored rows from the bound on.
    if (bound !== null && current.table_name && current.columns) {
      const staging = newName('s');
      const fresh = await read(bound, staging);
      const column = cursor(fresh.columns);
      if (column && sameShape(fresh.columns, current.columns)) {
        const names = fresh.columns
          .map((entry) => quote(entry.column ?? ''))
          .join(', ');
        const live = qualified(current.table_name);
        const total = await transaction(async (client) => {
          await client.query(
            'SELECT 1 FROM query_results WHERE id = $1 FOR UPDATE',
            [resultId],
          );
          await client.query(
            `DELETE FROM ${live} WHERE ${quote(column)} >= $1`,
            [bound],
          );
          await client.query(
            `INSERT INTO ${live} (${names}) SELECT ${names} FROM ${qualified(staging)}`,
          );
          const { rows: totals } = await client.query<{
            n: string;
            high: string | null;
          }>(
            `SELECT count(*) AS n, max(${quote(column)}) AS high FROM ${live}`,
          );
          if (Number(totals[0].n) > rowLimitFor(query.rowLimit)) {
            throw badRequest('The stored fragment would pass its row limit');
          }
          await client.query(
            `UPDATE query_results SET
               row_count = $2, watermark = $3, inputs_hash = $4,
               finished_at = now(), duration_ms = $5,
               attempt_status = 'succeeded', attempt_finished_at = now(),
               attempt_error = NULL
             WHERE id = $1`,
            [
              resultId,
              totals[0].n,
              totals[0].high,
              inputsHash,
              fresh.durationMs,
            ],
          );
          return Number(totals[0].n);
        }).catch((error: unknown) => {
          // The stored table is gone (dropped by hand): rebuild it in full.
          if ((error as { code?: string }).code === '42P01') return null;
          throw error;
        });
        await db.query(`DROP TABLE IF EXISTS ${qualified(staging)}`);
        created.length = 0;
        if (total !== null) {
          return {
            rowCount: total,
            incremental: true,
            durationMs: fresh.durationMs,
          };
        }
      }
      // The columns changed under it: start over.
      await db.query(`DROP TABLE IF EXISTS ${qualified(staging)}`);
      created.length = 0;
    }

    const table = newName('f');
    const built = await read(null, table);
    const column = cursor(built.columns);
    if (usesSinceBlock && !column) {
      throw badRequest(
        `A fragment that uses {{since_block}} must return a ${CURSOR_COLUMN} column`,
      );
    }
    if (column && usesSinceBlock) {
      await db.query(`CREATE INDEX ON ${qualified(table)} (${quote(column)})`);
    }
    await grantFragment(table);
    const previous = await transaction(async (client) => {
      const { rows: before } = await client.query<{
        previous_table_name: string | null;
      }>(
        'SELECT previous_table_name FROM query_results WHERE id = $1 FOR UPDATE',
        [resultId],
      );
      await client.query(
        `UPDATE query_results SET
           table_name = $2,
           previous_table_name = table_name,
           columns = $3,
           row_count = $4,
           truncated = FALSE,
           watermark = ${column && usesSinceBlock ? `(SELECT max(${quote(column)}) FROM ${qualified(table)})` : 'NULL'},
           built_at = now(),
           inputs_hash = $5,
           finished_at = now(),
           duration_ms = $6,
           attempt_status = 'succeeded',
           attempt_finished_at = now(),
           attempt_error = NULL
         WHERE id = $1`,
        [
          resultId,
          table,
          JSON.stringify(built.columns),
          built.rowCount,
          inputsHash,
          built.durationMs,
        ],
      );
      return before[0]?.previous_table_name ?? null;
    });
    created.length = 0;
    if (previous) {
      await db.query(`DROP TABLE IF EXISTS ${qualified(previous)}`);
    }
    return {
      rowCount: built.rowCount,
      incremental: false,
      durationMs: built.durationMs,
    };
  } catch (error) {
    for (const table of created) {
      await db
        .query(`DROP TABLE IF EXISTS ${qualified(table)}`)
        .catch(() => undefined);
    }
    await recordFailure(resultId, error);
    throw error;
  }
}

/**
 * Housekeeping: drop tables in the fragments schema that no result points at
 * any more — a superseded version's, or what a process that died left behind.
 * Young ones are left alone, as they may still be filling.
 */
export async function pruneFragments(): Promise<void> {
  const db = await appDb();
  const { rows } = await db.query<{ name: string }>(
    `SELECT c.relname AS name
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relkind = 'r'
       AND NOT EXISTS (
         SELECT 1 FROM query_results r
         WHERE r.table_name = c.relname OR r.previous_table_name = c.relname
       )`,
    [FRAGMENTS_SCHEMA],
  );
  const hourAgo = Date.now() - 3_600_000;
  for (const { name } of rows) {
    if (!NAME.test(name)) continue;
    const created = Number.parseInt(name.split('_')[1], 36);
    if (Number.isFinite(created) && created > hourAgo) continue;
    await db.query(`DROP TABLE IF EXISTS ${qualified(name)}`);
  }
}

export type StoredStatus = {
  network: string;
  /** `ready` once a table is stored; `failed` or `pending` while there is none. */
  status: 'ready' | 'pending' | 'failed';
  rowCount: number | null;
  /** Highest block stored, for a fragment that refreshes from a block. */
  watermark: number | null;
  finishedAt: string | null;
  /** The last refresh failed; the rows above are from before it. */
  lastError: string | null;
};

/** Where each data source's stored rows of a fragment stand. Editors only. */
export async function storedStatus(
  query: QueryRecord,
): Promise<StoredStatus[]> {
  if (
    query.kind !== 'fragment' ||
    query.refreshSeconds === null ||
    !query.current
  ) {
    return [];
  }
  const db = await appDb();
  const { rows } = await db.query<{
    network: string;
    table_name: string | null;
    row_count: string | null;
    watermark: string | null;
    finished_at: Date | null;
    attempt_status: string | null;
    attempt_error: string | null;
  }>(
    `SELECT network, table_name, row_count, watermark, finished_at,
            attempt_status, attempt_error
     FROM query_results WHERE query_version_id = $1 ORDER BY network`,
    [query.current.id],
  );
  return rows.map((row) => ({
    network: row.network,
    status: row.table_name
      ? 'ready'
      : row.attempt_status === 'failed'
        ? 'failed'
        : 'pending',
    rowCount: row.row_count === null ? null : Number(row.row_count),
    watermark: row.watermark === null ? null : Number(row.watermark),
    finishedAt: row.finished_at?.toISOString() ?? null,
    lastError: row.attempt_status === 'failed' ? row.attempt_error : null,
  }));
}
