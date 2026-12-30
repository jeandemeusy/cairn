import 'server-only';

import { Client } from 'pg';

import { ensureEnvUsers, pruneAuthState } from '../auth/session';
import { appDb } from '../db/app';
import { resolveNetworks, type NetworkConfig } from '../networks';
import { compile } from './compile';
import { collectDue } from './due-isolation';
import { inputsFingerprint, parameterKey } from './execute';
import { fragmentsConfigured } from '../db/fragments';
import { pruneFragments, refreshFragment } from './fragments';
import { pruneActiveRuns } from './cancel';
import { limits } from './limits';
import { materialize, pruneResults } from './results';
import { fragmentResolver, listQueries, type QueryRecord } from './store';
import { planFor } from './stored';
import { listResolver } from './lists';
import { sourcesOffered } from '../viz/dashboard-data';
import {
  dashboardIntervals,
  onScheduledDashboards,
} from './dashboard-schedule';
import { fragmentReaders } from './fragment-readers';
import { sourcesByFragment, storedOn } from './fragment-sources';
import { shorter } from './interval';
import { dashboardsShowing } from '../viz/store';

/**
 * Keeps scheduled queries' results fresh.
 *
 * One replica leads: it holds a session-level advisory lock on a dedicated
 * connection, and loses it only with that connection. The others keep trying
 * on every tick and take over within one tick if the leader goes away.
 *
 * A result is due when it has never been attempted, when its refresh interval
 * (its own, or that of a dashboard showing it when shorter) has passed since
 * the last attempt, or when what shaped it changed — a new
 * query version, a new fragment version, a different exit set. The last case
 * is how "change the exits, the dashboard follows" works without any
 * notification between replicas: the fingerprint no longer matches, so the next
 * tick reruns it. Failures are retried on the normal interval rather than in a
 * tight loop.
 */

const LEADER_LOCK = 0x61_72_72_62; // 'arrb'
const PRUNE_EVERY_MS = 10 * 60_000;
const STUCK_MS = 15 * 60_000;

let started = false;
let leader: Client | null = null;
let ticking = false;
let again = false;
let lastPrune = 0;

function tickMs(): number {
  const value = Number.parseInt(process.env.CAIRN_SCHEDULER_TICK_MS ?? '', 10);
  return Number.isFinite(value) && value >= 1_000 ? value : 10_000;
}

async function holdLeadership(): Promise<boolean> {
  if (leader) return true;
  const client = new Client({
    connectionString: process.env.APP_DATABASE_URL,
    application_name: 'cairn-scheduler',
  });
  client.on('error', () => {
    // The lock went with the connection; contend again on the next tick.
    if (leader === client) leader = null;
  });
  try {
    await client.connect();
    const { rows } = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [LEADER_LOCK],
    );
    if (rows[0]?.locked) {
      leader = client;
      return true;
    }
  } catch (error) {
    console.error(
      'Scheduler could not reach the app database:',
      (error as Error).message,
    );
  }
  await client.end().catch(() => undefined);
  return false;
}

type Job = { query: QueryRecord; network: NetworkConfig };

type AttemptRow = {
  network: string;
  attempt_status: string | null;
  attempt_started_at: Date | null;
  attempt_inputs_hash: string | null;
};

const ATTEMPTS = `SELECT network, attempt_status, attempt_started_at, attempt_inputs_hash
   FROM query_results WHERE query_version_id = $1 AND parameters_hash = $2`;

async function dueJobs(networks: NetworkConfig[]): Promise<Job[]> {
  const shown = await onScheduledDashboards();
  const queries = (
    await listQueries({ audience: 'editor', kind: 'query' })
  ).filter(
    (query) =>
      (query.refreshSeconds !== null || shown.has(query.slug)) && query.current,
  );
  if (!queries.length) return [];
  const db = await appDb();
  const jobs = await collectDue(
    queries,
    (query) => query.slug,
    async (query): Promise<FragmentJob[]> => {
      const version = query.current;
      if (!version) return [];
      let compiled;
      let key;
      try {
        compiled = await compile(
          version.sql,
          version.parameters,
          fragmentResolver(),
          listResolver(),
        );
        key = parameterKey(compiled, {});
      } catch (error) {
        // Typically a parameter without a default, or a fragment that was
        // archived. Nothing to run until an editor fixes it.
        console.error(
          `Scheduler skips ${query.slug}:`,
          (error as Error).message,
        );
        return [];
      }
      const { rows } = await db.query<AttemptRow>(ATTEMPTS, [
        version.id,
        key.hash,
      ]);
      const byNetwork = new Map(rows.map((row) => [row.network, row]));
      const dashboards = await dashboardsShowing(query.slug, 'editor');
      const configured = networks.map((network) => network.id);
      const offered = sourcesOffered(dashboards, configured, query.networks);
      const intervals = dashboardIntervals(
        dashboards,
        configured,
        query.networks,
      );
      return collectDue(
        networks.filter((entry) => offered.includes(entry.id)),
        (network) => `${query.slug} on ${network.id}`,
        async (network) => {
          const refreshSeconds = shorter(
            query.refreshSeconds,
            intervals.get(network.id) ?? null,
          );
          if (refreshSeconds === null) return [];
          const row = byNetwork.get(network.id);
          const started = row?.attempt_started_at?.getTime() ?? 0;
          if (
            row?.attempt_status === 'running' &&
            Date.now() - started < STUCK_MS
          ) {
            return [];
          }
          const overdue = Date.now() - (started + refreshSeconds * 1000);
          // Over the stored fragments a query reads on this data source, so a
          // refreshed fragment makes it due.
          const changed =
            row?.attempt_inputs_hash !==
            (await inputsFingerprint(
              (await planFor(version, network, { base: compiled })).compiled,
              network,
            ));
          return !row || overdue >= 0 || changed
            ? [{ query, network, overdue: changed ? Infinity : overdue }]
            : [];
        },
      );
    },
  );
  return jobs.sort((a, b) => b.overdue - a.overdue);
}

/**
 * Scheduled fragments that are due on a data source: never stored, past their
 * interval, or built from inputs that changed since. A fragment is only stored
 * when the connection queries over it will run on is configured, and only on
 * the sources where a query that reads it runs.
 */
async function dueFragments(networks: NetworkConfig[]): Promise<FragmentJob[]> {
  if (!fragmentsConfigured()) return [];
  const fragments = (
    await listQueries({ audience: 'editor', kind: 'fragment' })
  ).filter((query) => query.refreshSeconds !== null && query.current);
  if (!fragments.length) return [];
  const db = await appDb();
  const readers = await fragmentReaders();
  const readOn = sourcesByFragment(readers);
  const jobs = await collectDue(
    fragments,
    (query) => query.slug,
    async (query): Promise<FragmentJob[]> => {
      const version = query.current;
      if (!version || query.refreshSeconds === null) return [];
      const own = query.refreshSeconds;
      const readBy = readers.filter((reader) =>
        reader.fragments.includes(query.slug),
      );
      let compiled;
      let key;
      try {
        compiled = await compile(
          version.sql,
          version.parameters,
          fragmentResolver(),
          listResolver(),
        );
        key = parameterKey(compiled, {});
      } catch (error) {
        console.error(
          `Scheduler skips ${query.slug}:`,
          (error as Error).message,
        );
        return [];
      }
      const { rows } = await db.query<AttemptRow>(ATTEMPTS, [
        version.id,
        key.hash,
      ]);
      const byNetwork = new Map(rows.map((row) => [row.network, row]));
      return collectDue(
        networks.filter((network) => storedOn(readOn, query.slug, network.id)),
        (network) => `${query.slug} on ${network.id}`,
        async (network) => {
          // As often as the dashboards over it want, or they would redraw the
          // same rows.
          const refreshSeconds = readBy.reduce(
            (least, reader) =>
              Math.min(least, reader.intervals.get(network.id) ?? least),
            own,
          );
          const row = byNetwork.get(network.id);
          const started = row?.attempt_started_at?.getTime() ?? 0;
          if (
            row?.attempt_status === 'running' &&
            Date.now() - started < STUCK_MS
          ) {
            return [];
          }
          const overdue = Date.now() - (started + refreshSeconds * 1000);
          const changed =
            row?.attempt_inputs_hash !==
            (await inputsFingerprint(compiled, network));
          return !row || overdue >= 0 || changed
            ? [{ query, network, overdue: changed ? Infinity : overdue }]
            : [];
        },
      );
    },
  );
  return jobs.sort((a, b) => b.overdue - a.overdue);
}

type FragmentJob = Job & { overdue: number };

async function runDue(): Promise<void> {
  let networks: NetworkConfig[];
  try {
    networks = resolveNetworks();
  } catch (error) {
    console.error('Scheduler has no networks:', (error as Error).message);
    return;
  }
  // Fragments first: a query over one is due as soon as it is refreshed, and
  // that is worked out only after, so it runs in this same pass.
  await runJobs(await dueFragments(networks), async (job) => {
    try {
      const run = await refreshFragment({
        query: job.query,
        network: job.network,
        trigger: 'schedule',
        startedBy: 'scheduler',
      });
      console.info(
        `Stored fragment ${job.query.slug} on ${job.network.id}: ${run.rowCount} rows, ${run.incremental ? 'incremental' : 'full'}, ${Math.round(run.durationMs / 1000)} s`,
      );
    } catch (error) {
      console.error(
        `Storing fragment ${job.query.slug} on ${job.network.id} failed:`,
        (error as Error).message,
      );
    }
  });
  const jobs = await dueJobs(networks);
  await runJobs(jobs, async (job) => {
    try {
      await materialize({
        query: job.query,
        network: job.network,
        supplied: {},
        trigger: 'schedule',
        startedBy: 'scheduler',
      });
    } catch (error) {
      // Already recorded on the result row, where an editor will see it.
      console.error(
        `Scheduled run of ${job.query.slug} on ${job.network.id} failed:`,
        (error as Error).message,
      );
    }
  });
}

async function runJobs(
  jobs: Job[],
  run: (job: Job) => Promise<void>,
): Promise<void> {
  // One scheduled run per data source at a time, sources in parallel but at
  // most CAIRN_SCHEDULER_CONCURRENCY at once overall: refreshes never take
  // more than one of a source's query connections, leaving the rest to
  // editors, and many sources do not mean many heavy runs together.
  const slots = semaphore(limits().schedulerConcurrency);
  const byNetwork = new Map<string, Job[]>();
  for (const job of jobs) {
    const list = byNetwork.get(job.network.id) ?? [];
    list.push(job);
    byNetwork.set(job.network.id, list);
  }
  await Promise.all(
    [...byNetwork.values()].map(async (list) => {
      for (const job of list) {
        const release = await slots();
        try {
          await run(job);
        } finally {
          release();
        }
      }
    }),
  );
}

/** At most `size` holders at once; `acquire()` resolves with the release. */
function semaphore(size: number): () => Promise<() => void> {
  let free = Math.max(1, size);
  const waiting: Array<() => void> = [];
  return async () => {
    if (free > 0) free -= 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    };
  };
}

async function tick(): Promise<void> {
  if (ticking) {
    again = true;
    return;
  }
  ticking = true;
  try {
    do {
      again = false;
      if (!(await holdLeadership())) return;
      await ensureEnvUsers();
      await runDue();
      if (Date.now() - lastPrune > PRUNE_EVERY_MS) {
        lastPrune = Date.now();
        await pruneAuthState();
        await pruneResults();
        await pruneFragments();
        await pruneActiveRuns();
      }
    } while (again);
  } catch (error) {
    console.error('Scheduler tick failed:', error);
  } finally {
    ticking = false;
  }
}

/** Starts the loop once per process. A no-op without an app database. */
export function startScheduler(): void {
  if (started || !process.env.APP_DATABASE_URL?.trim()) return;
  started = true;
  const timer = setInterval(() => void tick(), tickMs());
  timer.unref();
  setTimeout(() => void tick(), 1_000).unref();
}

/**
 * Asks for a tick now rather than at the next interval, after something that
 * makes results due — new exits, a new version. Only speeds things up on the
 * leader; elsewhere the leader's own next tick catches it.
 */
export function nudgeScheduler(): void {
  if (started) void tick();
}

/** Tests only: one synchronous pass, as the leader. */
export async function runSchedulerOnce(): Promise<void> {
  await tick();
}

/** Tests only. */
export async function releaseLeadership(): Promise<void> {
  const client = leader;
  leader = null;
  await client?.end().catch(() => undefined);
}
