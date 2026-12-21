import 'server-only';

import { Pool } from 'pg';

import { HttpError } from '../api/errors';
import { redact } from '../api/redact';
import { appDb } from './app';
import {
  cachedCheck,
  clearCachedChecks,
  rolePrivilegeProblems,
} from './role-audit';

/**
 * The connection hand-written chart SQL runs on.
 *
 * APP_CHARTS_DATABASE_URL logs in to the application database as a role of
 * its own, separate from the app's. That role may call one function,
 * `chart_access.result_rows`, which returns the rows of a stored result for a
 * ticket the app issued for the run (see 0007_chart_access.sql), and nothing
 * else: no table, no schema it can create in, no role it belongs to. A chart
 * therefore reads its own query's result and nothing more, and because the
 * connection is that role from the start there is no `SET ROLE` to undo.
 *
 * Before the first chart runs, and every few minutes after, the role is
 * checked for anything more it could do; SQL charts are refused while it
 * could. Without the variable they are refused too. Step charts read through
 * the same role when it is configured; without it they run on the app's own
 * connection, with the app's rights.
 */

const CHECK_MS = 5 * 60_000;

let pool: Pool | undefined;

let logged: { text: string; at: number } | undefined;

/**
 * A 503 whose detail is for editors. Readers are shown a generic failure by
 * the routes; the reason is logged here, once per CHECK_MS while it lasts.
 */
function refused(text: string): HttpError {
  if (!logged || logged.text !== text || Date.now() - logged.at > CHECK_MS) {
    logged = { text, at: Date.now() };
    console.error('Charts unavailable:', redact(text));
  }
  return new HttpError(503, text);
}

function url(): string | null {
  return process.env.APP_CHARTS_DATABASE_URL?.trim() || null;
}

/** Whether a charts role is configured at all. */
export function chartsConfigured(): boolean {
  return url() !== null;
}

function poolFor(connectionString: string): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString,
      // Chart SQL is light by design and bounded at ten seconds; a few at once
      // is plenty, and keeps a burst of them from crowding out anything else.
      max: 4,
      idleTimeoutMillis: 30_000,
      application_name: 'cairn-charts',
    });
    // Once, at creation: this runs on every chart, and a listener per call
    // would pile up.
    pool.on('error', (error) => {
      console.error('Charts pool:', error.message);
    });
  }
  return pool;
}

/**
 * Everything the charts role could do beyond calling result_rows, as a
 * sentence each; empty when it can do nothing more.
 */
async function inspect(
  charts: Pool,
): Promise<{ role: string; problem: string | null }> {
  const app = await appDb();
  const [{ rows: who }, { rows: appWho }] = await Promise.all([
    charts.query<{ role: string; database: string }>(
      'SELECT current_user AS role, current_database() AS database',
    ),
    app.query<{ role: string; database: string }>(
      'SELECT current_user AS role, current_database() AS database',
    ),
  ]);
  const role = who[0].role;
  if (role === appWho[0].role) {
    return {
      role,
      problem:
        'it logs in as the same role as APP_DATABASE_URL; give it a role of its own',
    };
  }
  if (who[0].database !== appWho[0].database) {
    return {
      role,
      problem: `it connects to database ${who[0].database}, not the app's ${appWho[0].database}`,
    };
  }

  // The one thing it may do. The app owns the function, so it grants it.
  for (const statement of [
    'GRANT USAGE ON SCHEMA chart_access TO %I',
    'GRANT EXECUTE ON FUNCTION chart_access.result_rows(text) TO %I',
  ]) {
    const { rows: built } = await app.query<{ sql: string }>(
      'SELECT format($1::text, $2::text) AS sql',
      [statement, role],
    );
    await app.query(built[0].sql);
  }

  const problems = await rolePrivilegeProblems(charts, {
    allowRead: false,
    confined: true,
  });
  return {
    role,
    problem: problems.length
      ? problems.map((problem) => problem.text).join('; ')
      : null,
  };
}

/**
 * The charts pool, once its role is known to hold nothing more than it
 * should; a 503 that says why otherwise.
 */
export async function chartsDb(): Promise<Pool> {
  const connectionString = url();
  if (!connectionString) {
    throw refused(
      'SQL charts are off: APP_CHARTS_DATABASE_URL is not set (see docs/charts-and-dashboards.md). Step charts do not need it.',
    );
  }
  const charts = poolFor(connectionString);
  let check: { role: string; problem: string | null };
  try {
    check = await cachedCheck('charts', CHECK_MS, () => inspect(charts));
  } catch (error) {
    throw refused(
      `Charts are unavailable: cannot reach APP_CHARTS_DATABASE_URL (${(error as Error).message})`,
    );
  }
  if (check.problem) {
    throw refused(
      `Charts are off: their role ${check.role} ${check.problem}. It should be able to do nothing but log in (see docs/charts-and-dashboards.md).`,
    );
  }
  return charts;
}

/** Closes the pool. Tests only. */
export async function closeChartsDb(): Promise<void> {
  const current = pool;
  pool = undefined;
  clearCachedChecks('charts');
  logged = undefined;
  await current?.end();
}
