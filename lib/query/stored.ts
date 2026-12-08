import 'server-only';

import { createHash } from 'node:crypto';

import { appDb } from '../db/app';
import {
  FRAGMENTS_SCHEMA,
  fragmentsConfigured,
  fragmentsNetwork,
} from '../db/fragments';
import type { NetworkConfig } from '../networks';
import { compile, type Compiled, type ResolveFragment } from './compile';
import { listResolver } from './lists';
import type { ParameterDefinition } from './params';
import { foreignTables } from './scan';
import { describeSchema } from './schema';
import { fragmentResolver } from './store';

/**
 * Which statement a query runs, and where.
 *
 * A scheduled fragment is stored: its rows sit in a table of the `fragments`
 * schema, refreshed on its own schedule (fragments.ts). A query that names it
 * can read that table instead of computing the fragment again, but only when
 * every table the statement then reads is a stored fragment, because it then
 * runs in the application database and cannot also reach the data source.
 * Anything else, or a fragment nothing has stored yet, keeps the query as it
 * always was: the fragment inlined, run on the data source.
 */

/** A live stored table of a fragment; a staging table starts with `s_`. */
export const FRAGMENT_TABLE = /^f_[0-9a-z]+_[0-9a-f]{8}$/;

/** What identifies a result of a fragment: it takes no parameters. */
export const NO_PARAMETERS_HASH = createHash('sha256')
  .update(JSON.stringify({}))
  .digest('hex');

type Source = { sql: string; parameters: ParameterDefinition[] };

export type Plan = {
  compiled: Compiled;
  /** Where the statement runs: the data source, or the stored fragments. */
  runOn: NetworkConfig;
};

/** The stored tables ready on a network, by the fragment version they hold. */
async function readyTables(
  versionIds: string[],
  network: string,
): Promise<Map<string, { table: string; finishedAt: string }>> {
  const db = await appDb();
  const { rows } = await db.query<{
    query_version_id: string;
    table_name: string;
    finished_at: Date;
  }>(
    `SELECT query_version_id, table_name, finished_at FROM query_results
     WHERE query_version_id = ANY ($1) AND network = $2
       AND parameters_hash = $3
       AND table_name IS NOT NULL AND finished_at IS NOT NULL`,
    [versionIds, network, NO_PARAMETERS_HASH],
  );
  return new Map(
    rows
      .filter((row) => FRAGMENT_TABLE.test(row.table_name))
      .map((row) => [
        row.query_version_id,
        { table: row.table_name, finishedAt: row.finished_at.toISOString() },
      ]),
  );
}

/**
 * Compiles a query for one data source, reading stored fragments where it can.
 *
 * `base` is the same SQL compiled with every fragment inlined, when the caller
 * has it already. `inline` forces that form, which is how a statement that
 * met a problem over the stored tables is run again.
 */
export async function planFor(
  source: Source,
  network: NetworkConfig,
  options: {
    resolve?: ResolveFragment;
    base?: Compiled;
    inline?: boolean;
  } = {},
): Promise<Plan> {
  const resolve = options.resolve ?? fragmentResolver();
  const base =
    options.base ??
    (await compile(source.sql, source.parameters, resolve, listResolver()));
  const inlined: Plan = { compiled: base, runOn: network };
  if (options.inline || !base.storable.length || !fragmentsConfigured()) {
    return inlined;
  }

  const ready = await readyTables(
    base.storable.map((fragment) => fragment.versionId),
    network.id,
  );
  if (!ready.size) return inlined;
  const compiled = await compile(
    source.sql,
    source.parameters,
    resolve,
    listResolver(),
    {
      stored: ({ versionId }) => {
        const hit = ready.get(versionId);
        return hit
          ? {
              relation: `${FRAGMENTS_SCHEMA}.${hit.table}`,
              finishedAt: hit.finishedAt,
            }
          : null;
      },
    },
  );
  if (!compiled.stored.length) return inlined;

  // What is left must read stored tables alone. The data source's table
  // names are what to look for; if they cannot be had, stay on the source.
  let known: Set<string>;
  try {
    known = new Set(
      (await describeSchema(network)).tables.map((table) => table.name),
    );
  } catch {
    return inlined;
  }
  if (foreignTables(compiled.text, known, FRAGMENTS_SCHEMA).length) {
    return inlined;
  }
  return { compiled, runOn: fragmentsNetwork() };
}
