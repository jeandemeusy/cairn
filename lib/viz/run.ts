import 'server-only';

import { randomBytes } from 'node:crypto';

import type { FieldDef, PoolClient, QueryConfig } from 'pg';

import { HttpError, badRequest } from '../api/errors';
import { appDb } from '../db/app';
import { chartsConfigured, chartsDb } from '../db/charts';
import type { NetworkConfig } from '../networks';
import { networks as configuredSources } from '../query/networks';
import { restrictTargets } from '../query/sources';
import {
  columnType,
  STORAGE_TYPE,
  toJsonValue,
  type ColumnType,
} from '../query/columns';
import {
  isResultTable,
  locateResults,
  quote,
  storedRelation,
  type Located,
  type NetworkStatus,
} from '../query/results';
import { byteLimits } from '../query/limits';
import {
  estimateBytes,
  FIRST_BATCH_ROWS,
  nextBatchRows,
  TYPES,
  tooLarge,
} from '../query/runner';
import { segments } from '../query/scan';
import type { QueryRecord } from '../query/store';
import { chartCacheKey, isFresh } from './cache-ttl';
import type { Comparison } from './comparison';
import type { VisualizationConfig } from './config';
import { PLACEHOLDER, rangePartSql, type RangePart } from './placeholders';
import { MAX_ROWS, buildSql, type Column } from './transform';

/**
 * Runs a visualization over its query's stored result.
 *
 * Reads only the application database — the result tables a query run wrote —
 * so a dashboard of twenty charts costs twenty small queries against local
 * tables and not one against a data source. Each run is read-only, time-limited and
 * in UTC, and leaves its connection as it found it. Hand-written SQL runs on a
 * connection of its own (lib/db/charts.ts), as a role that can read nothing
 * but the rows it is handed through a ticket for this run.
 *
 * Outputs are cached (CAIRN_CHART_CACHE_SECONDS, default 10 minutes), keyed by
 * the result tables they read: a refresh writes new tables, so a new result is
 * never hidden behind an old cache entry.
 */

const TIMEOUT_MS = 10_000;
const CACHE_LIMIT = 500;

export type VisualizationData = {
  queryVersion: number | null;
  columns: Column[];
  rows: unknown[][];
  truncated: boolean;
  networks: NetworkStatus[];
  /** Nothing stored yet on any requested network. */
  pending: boolean;
  /** A number tile compared with its previous period: what it was then. */
  comparison?: Comparison;
};

const cache = new Map<string, { at: number; data: VisualizationData }>();

function remember(key: string, data: VisualizationData) {
  cache.set(key, { at: Date.now(), data });
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
}

/**
 * Charts computed at once, on this replica. A chart that is not cached takes
 * a connection for up to ten seconds; without a bound, a burst of them —
 * someone cycling a text variable — would hold the app database's pool and
 * stall logins and saves with it. Beyond CAIRN_CHART_CONCURRENCY (4) running
 * and CAIRN_CHART_QUEUE (32) waiting, a chart answers 429.
 */
const computing = { running: 0, waiting: [] as Array<() => void> };

function chartSetting(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

async function startComputing(): Promise<void> {
  if (computing.running < chartSetting('CAIRN_CHART_CONCURRENCY', 4)) {
    computing.running += 1;
    return;
  }
  if (computing.waiting.length >= chartSetting('CAIRN_CHART_QUEUE', 32)) {
    throw new HttpError(
      429,
      'Too many charts are being drawn; try again shortly.',
      {
        headers: { 'retry-after': '5' },
      },
    );
  }
  // The slot is handed over by the run that ends, not counted again here.
  await new Promise<void>((resolve) => computing.waiting.push(resolve));
}

function stopComputing(): void {
  const next = computing.waiting.shift();
  if (next) next();
  else computing.running -= 1;
}

/** How long a chart run's tickets stay valid, beyond its own time limit. */
const TICKET_SLACK_MS = 30_000;

/**
 * The stored rows as hand-written chart SQL reads them: each network's table
 * through `chart_access.result_rows`, for a ticket bound as a parameter. The
 * same shape as `storedRelation`, which the step builder reads directly.
 * `marker` stands where each ticket's parameter goes, numbered once the
 * variables have taken theirs.
 */
function ticketedRelation(tables: Located['tables'], marker: string): string {
  const columns = tables[0].columns;
  // A query that names a column `network` itself keeps it.
  const multi = !columns.some((column) => column.name === 'network');
  const names = columns.map((column) => quote(column.column ?? column.name));
  const definition = [
    'arrakis_row bigint',
    ...columns.map(
      (column) =>
        `${quote(column.column ?? column.name)} ${STORAGE_TYPE[column.type]}`,
    ),
  ].join(', ');
  const select = tables
    .map((entry, index) => {
      if (!/^[a-z0-9-]+$/.test(entry.network)) {
        throw new Error(`Unexpected network id ${entry.network}`);
      }
      return `SELECT ${multi ? `'${entry.network}'::text AS network, ${index} AS cairn_network_order, ` : ''}arrakis_row, ${names.join(', ')} FROM chart_access.result_rows(${marker}${index}_) AS stored_${index}(${definition})`;
    })
    .join('\nUNION ALL\n');
  return `SELECT ${multi ? 'network, ' : ''}${names.join(', ')} FROM (${select}) AS stored ORDER BY ${multi ? 'cairn_network_order, ' : ''}arrakis_row`;
}

/**
 * Expands hand-written visualization SQL: `{{result}}` becomes a subquery over
 * `relation` (the stored rows, after the chart's steps), `{{name}}` a variable
 * bound as text, `{{name.unit}}` a part of a range (placeholders.ts). The relation is written once, as the `with` clause the caller
 * puts before the statement (empty when the SQL never names `{{result}}`),
 * however often the SQL reads it. `relation.values` are the parameters it
 * already uses, numbered first. Like saved queries, positional parameters and
 * a second statement are refused.
 */
function expandSql(
  sql: string,
  relation: { sql: string; values: unknown[] },
  vars: Record<string, string | undefined>,
): { text: string; values: unknown[]; with: string } {
  // The relation's parameters only count when its SQL is written out, which
  // is when the SQL names {{result}}; an unused one would be an error.
  // Same segments and pattern as the expansion below, so the two never disagree.
  const usesResult = segments(sql).some(
    (segment) =>
      segment.code &&
      [...segment.text.matchAll(PLACEHOLDER)].some(([, name]) => name === 'result'),
  );
  const values: unknown[] = usesResult ? [...relation.values] : [];
  const slots = new Map<string, number>();
  // Random, so SQL cannot already be using it for a CTE of its own.
  const name = `cairn_result_${randomBytes(8).toString('hex')}`;
  let used = false;
  let text = '';
  for (const segment of segments(sql)) {
    if (!segment.code) {
      text += segment.text;
      continue;
    }
    if (/\$\d/.test(segment.text)) {
      throw badRequest(
        'Positional parameters like $1 are not allowed; use {{name}}',
      );
    }
    text += segment.text.replace(
      PLACEHOLDER,
      (whole, variable: string, part: RangePart | undefined) => {
        if (variable === 'result') {
          if (part) throw badRequest(`${whole} is not a range variable`);
          used = true;
          // A subquery, as `{{result}}` has always been, so saved SQL that
          // writes `IN {{result}}` or `FROM ({{result}})` still parses.
          return `(SELECT * FROM ${name})`;
        }
        if (part)
          return rangePartSql(part, vars[variable], (value) => {
            values.push(value);
            return `$${values.length}`;
          });
        let slot = slots.get(variable);
        if (slot === undefined) {
          values.push(vars[variable] ?? null);
          slot = values.length;
          slots.set(variable, slot);
        }
        return `$${slot}::text`;
      },
    );
  }
  const trimmed = text.trim().replace(/;\s*$/, '');
  for (const segment of segments(trimmed)) {
    if (segment.code && segment.text.includes(';')) {
      throw badRequest('Only a single statement is allowed');
    }
  }
  if (
    /\{\{/.test(
      segments(trimmed)
        .filter((s) => s.code)
        .map((s) => s.text)
        .join(''),
    )
  ) {
    throw badRequest(
      'Unrecognized placeholder; use {{result}} or {{variable}}',
    );
  }
  return {
    text: trimmed,
    values,
    with: used ? `WITH ${name} AS (\n${relation.sql}\n)\n` : '',
  };
}

export async function runVisualization(options: {
  query: QueryRecord;
  config: VisualizationConfig;
  targets: NetworkConfig[];
  vars: Record<string, string | undefined>;
  /** The variables that take several values, with commas between them. */
  several?: string[];
  /** Cache identity; omit for previews of unsaved configs. */
  cacheKey?: string;
}): Promise<VisualizationData> {
  const { query, config, vars } = options;
  const targets = restrictTargets(
    options.targets,
    query.networks,
    configuredSources().map((entry) => entry.id),
  );
  if (!targets.length) {
    throw badRequest(
      `"${query.slug}" runs on ${query.networks?.join(', ')}, not on ${options.targets.map((entry) => entry.id).join(', ')}`,
    );
  }
  // Refused up front, with the reason, when charts have no safe role. Steps
  // run on that role too whenever one is configured; only a deployment
  // without APP_CHARTS_DATABASE_URL runs them on the app's connection.
  const charts = config.sql || chartsConfigured() ? await chartsDb() : null;
  const db = await appDb();
  const multi = targets.length > 1;

  for (let attempt = 0; ; attempt += 1) {
    const located = await locateResults({ query, targets, supplied: {} });
    if (!located.tables.length) {
      return {
        queryVersion: query.current?.version ?? null,
        columns: [],
        rows: [],
        truncated: false,
        networks: located.networks,
        pending: true,
      };
    }
    // Always with a `network` column, even for one network, so a chart
    // that counts or splits by network reads the same columns whichever
    // network the viewer picks.
    const relation = storedRelation(located.tables, true);
    const key = chartCacheKey({
      config: options.cacheKey ?? config,
      tables: located.tables.map((entry) => entry.table),
      vars: options.several?.length ? [vars, options.several] : vars,
      multi,
    });
    const hit = cache.get(key);
    if (hit && isFresh(hit.at)) {
      return {
        ...hit.data,
        queryVersion: query.current?.version ?? null,
        networks: located.networks,
      };
    }

    let text: string;
    let values: unknown[];
    let declared: Column[] | null = null;
    const tickets: string[] = [];
    const ticketed: string[] = [];
    const marker = `cairn_ticket_${randomBytes(8).toString('hex')}_`;
    const stored = ticketedRelation(located.tables, marker);
    // A ticket for each table the SQL reads; none when it never names
    // {{result}}, since an unused parameter is an error.
    const issue = () => {
      for (const [index, entry] of located.tables.entries()) {
        const slot = `${marker}${index}_`;
        if (!text.includes(slot)) continue;
        const ticket = randomBytes(32).toString('base64url');
        tickets.push(ticket);
        ticketed.push(entry.table);
        values.push(ticket);
        text = text.replaceAll(slot, `$${values.length}::text`);
      }
    };
    if (config.sql) {
      // Steps run first, so `{{result}}` is the rows they leave: a range
      // step windows a SQL chart the way it windows any other. Their final
      // sort is dropped: the SQL reads the rows as a relation.
      const { sql: relationSql, values: relationValues } = config.steps.length
        ? buildSql(
            { sql: stored, columns: relation.columns },
            config.steps,
            vars,
            options.several,
          )
        : { sql: stored, values: [] };
      const expanded = expandSql(
        config.sql,
        { sql: relationSql, values: relationValues },
        vars,
      );
      ({ text, values } = expanded);
      text = `${expanded.with}SELECT * FROM (\n${text}\n) AS visualization`;
      issue();
    } else {
      // On the charts role the stored rows come through a ticket, like
      // hand-written SQL; the role reads no table itself.
      const built = buildSql(
        {
          sql: charts ? stored : relation.sql,
          columns: relation.columns,
        },
        config.steps,
        vars,
        options.several,
      );
      ({ values } = built);
      text = `${built.sql}${built.orderBy}`;
      declared = built.columns;
      if (charts) issue();
    }
    text = `${text} LIMIT ${MAX_ROWS + 1}`;

    // A slot first, then the tickets: a chart waiting its turn must not let
    // them expire, and one turned away must not leave any behind.
    await startComputing();
    let client: PoolClient;
    try {
      if (tickets.length)
        await db.query(
          `INSERT INTO chart_access.tickets (ticket, table_name, expires_at)
           SELECT ticket, name, now() + make_interval(secs => $3)
           FROM unnest($1::text[], $2::text[]) AS issued(ticket, name)`,
          [
            tickets,
            ticketed.map((table) => {
              if (!isResultTable(table)) {
                throw new Error(`Not a result table name: ${table}`);
              }
              return table;
            }),
            (TIMEOUT_MS + TICKET_SLACK_MS) / 1000,
          ],
        );
      client = await (charts ?? db).connect();
    } catch (error) {
      stopComputing();
      if (tickets.length) {
        await db
          .query('DELETE FROM chart_access.tickets WHERE ticket = ANY ($1)', [
            tickets,
          ])
          .catch(() => undefined);
      }
      throw error;
    }
    let broken = false;
    try {
      const began = Date.now();
      await client.query('BEGIN READ ONLY');
      await client.query(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`);
      await client.query("SET LOCAL TimeZone = 'UTC'");
      // Extended protocol even without values: the simple one would accept a
      // second statement, outside the read-only transaction and its timeout.
      // `queryMode` is honoured by pg but missing from its type definitions.
      // Read through a cursor, in batches, so a wide result is cut off at its
      // byte limit instead of being held whole.
      await client.query({
        text: `DECLARE cairn_chart NO SCROLL CURSOR FOR ${text}`,
        values,
        queryMode: 'extended',
      } as QueryConfig<unknown[]> & { queryMode: 'extended' });
      const maxBytes = byteLimits().chart;
      let fields: FieldDef[] | null = null;
      const fetched: unknown[][] = [];
      let bytes = 0;
      let batchRows = FIRST_BATCH_ROWS;
      for (;;) {
        // The time limit covers the whole chart, not each batch: SQL that
        // yields a row at a time cannot outlive it by being fetched in pieces.
        const remaining = TIMEOUT_MS - (Date.now() - began);
        if (remaining <= 0)
          throw Object.assign(new Error('timeout'), { code: '57014' });
        await client.query(`SET LOCAL statement_timeout = ${remaining}`);
        const wanted = batchRows;
        const batch = await client.query<unknown[]>({
          text: `FETCH FORWARD ${wanted} FROM cairn_chart`,
          rowMode: 'array',
          types: TYPES,
        });
        fields ??= batch.fields;
        const size = estimateBytes(batch.rows);
        bytes += size;
        if (batch.rows.length) {
          batchRows = nextBatchRows(size, batch.rows.length);
        }
        if (bytes > maxBytes) {
          throw tooLarge(maxBytes, 'CAIRN_CHART_MAX_BYTES');
        }
        for (const row of batch.rows) fetched.push(row);
        if (batch.rows.length < wanted) break;
      }
      await client.query('COMMIT');
      const columns: Column[] =
        declared ??
        (fields ?? []).map((field) => ({
          name: field.name,
          type: columnType(field.dataTypeID) as ColumnType,
        }));
      const rows = fetched.map((row) => row.map(toJsonValue));
      const data: VisualizationData = {
        queryVersion: query.current?.version ?? null,
        columns,
        rows: rows.slice(0, MAX_ROWS),
        truncated: rows.length > MAX_ROWS,
        networks: located.networks,
        pending: false,
      };
      // Large outputs are tables people page through, not dashboard tiles;
      // keeping them would make the cache the biggest thing in the process.
      if (rows.length <= 5_000) remember(key, data);
      return data;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {
        broken = true;
      });
      const code = (error as { code?: string }).code;
      // A swap dropped the table between locating and reading it; the new one
      // is already committed, so looking again finds it.
      if (code === '42P01' && attempt < 2) continue;
      if (code === '57014') {
        throw new HttpError(
          408,
          `Visualization took longer than ${TIMEOUT_MS / 1000} s`,
        );
      }
      if (code === '42501') {
        throw badRequest(
          'That SQL reads something other than {{result}}, which is not allowed',
        );
      }
      if (typeof code === 'string' && /^(22|42)/.test(code)) {
        throw badRequest((error as Error).message, { sqlstate: code });
      }
      throw error;
    } finally {
      // Whatever the SQL changed for the session — a setting through
      // set_config(…, false), an advisory lock — must not reach the next
      // run handed this connection: it goes back clean, or not at all.
      if (!broken) {
        await client.query('DISCARD ALL').catch(() => {
          broken = true;
        });
      }
      client.release(broken);
      stopComputing();
      if (tickets.length) {
        await db
          .query('DELETE FROM chart_access.tickets WHERE ticket = ANY ($1)', [
            tickets,
          ])
          .catch(() => undefined);
      }
    }
  }
}
