import 'server-only';

/**
 * How long a run may take and how much it may keep: the server's defaults and
 * ceilings, from the environment, and a query's own settings within them.
 *
 *   CAIRN_QUERY_TIMEOUT_MS        a preview's default            30 s
 *   CAIRN_MATERIALIZE_TIMEOUT_MS  a stored run's default         2 min
 *   CAIRN_QUERY_TIMEOUT_MAX_MS    the most a query may ask for   10 min
 *   CAIRN_RESULT_ROW_LIMIT        rows a stored result keeps     5,000,000
 *   CAIRN_SCHEDULER_CONCURRENCY   scheduled runs at once,
 *                                   across every data source       2
 */

function integer(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function limits() {
  return {
    previewTimeoutMs: integer('CAIRN_QUERY_TIMEOUT_MS', 30_000),
    storeTimeoutMs: integer('CAIRN_MATERIALIZE_TIMEOUT_MS', 120_000),
    maxTimeoutMs: integer('CAIRN_QUERY_TIMEOUT_MAX_MS', 600_000),
    resultRowLimit: integer('CAIRN_RESULT_ROW_LIMIT', 5_000_000),
    schedulerConcurrency: integer('CAIRN_SCHEDULER_CONCURRENCY', 2),
  };
}

/** The time a run gets: the query's own, else the default, never over the ceiling. */
export function timeoutFor(
  kind: 'preview' | 'store',
  querySeconds: number | null | undefined,
): number {
  const settings = limits();
  const wanted =
    querySeconds != null
      ? querySeconds * 1_000
      : kind === 'preview'
        ? settings.previewTimeoutMs
        : settings.storeTimeoutMs;
  return Math.min(wanted, settings.maxTimeoutMs);
}

/** The rows a stored result keeps: the query's own cap, within the server's. */
export function rowLimitFor(queryLimit: number | null | undefined): number {
  const ceiling = limits().resultRowLimit;
  return Math.min(queryLimit ?? ceiling, ceiling);
}

/**
 * The byte limits on what a run, a stored run or a chart may return. A value
 * that is set but not a positive integer is refused, loudly, instead of being
 * ignored: a typo must not leave a limit off.
 *
 *   CAIRN_RESULT_MAX_BYTES         a run that returns its rows   256 MiB
 *   CAIRN_STORED_RESULT_MAX_BYTES  a run that is stored          2 GiB
 *   CAIRN_CHART_MAX_BYTES          one chart's SQL               32 MiB
 */
function strictInteger(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
}

const MIB = 1024 * 1024;

export function byteLimits() {
  return {
    result: strictInteger('CAIRN_RESULT_MAX_BYTES', 256 * MIB),
    stored: strictInteger('CAIRN_STORED_RESULT_MAX_BYTES', 2048 * MIB),
    chart: strictInteger('CAIRN_CHART_MAX_BYTES', 32 * MIB),
  };
}
