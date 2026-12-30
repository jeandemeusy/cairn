/**
 * What a query usually costs to run, read off its recent stored runs: how
 * long it takes, how many rows it returns, and how close its slowest runs
 * come to the time limit. Pure, so the workbench and the tests share it.
 */

export type RecentRun = {
  status: "running" | "succeeded" | "failed";
  durationMs: number | null;
  rowCount: string | null;
  limitMs: number;
};

export type RunCost = {
  medianMs: number;
  p95Ms: number;
  /** The median row count of the runs that succeeded, when any did. */
  rows: number | null;
  /** The 95th percentile as a share of the time limit, 0 to 1 and beyond. */
  limitShare: number;
  /** `warn` once the slowest runs come near the limit. */
  tone: "normal" | "warn";
  runs: number;
};

/** Fewer runs than this say too little to call a time usual. */
const MIN_RUNS = 3;
/** The share of the limit from which the hint warns. */
const WARN_FROM = 0.75;

function percentile(sorted: number[], p: number): number {
  const at = (sorted.length - 1) * p;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

export function runCost(runs: RecentRun[]): RunCost | null {
  // Failed runs count towards the time: one cut off at its limit is the
  // slowest kind, as in Manage → Runs.
  const finished = runs.filter(
    (run) => run.status !== "running" && run.durationMs !== null,
  );
  if (finished.length < MIN_RUNS) return null;
  const times = finished
    .map((run) => run.durationMs as number)
    .sort((a, b) => a - b);
  const counts = runs
    .filter((run) => run.status === "succeeded" && run.rowCount !== null)
    .map((run) => Number(run.rowCount))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const p95Ms = Math.round(percentile(times, 0.95));
  const limitMs = finished[0].limitMs;
  const limitShare = limitMs > 0 ? p95Ms / limitMs : 0;
  return {
    medianMs: Math.round(percentile(times, 0.5)),
    p95Ms,
    rows: counts.length ? Math.round(percentile(counts, 0.5)) : null,
    limitShare,
    tone: limitShare >= WARN_FROM ? "warn" : "normal",
    runs: finished.length,
  };
}

/**
 * What a schedule comes to in a day: a run every interval on each data source,
 * each taking the usual time.
 */
export function dayCost(
  medianMs: number,
  refreshSeconds: number,
  sources: number,
): { runs: number; ms: number } {
  const runs = Math.round((86_400 / refreshSeconds) * Math.max(1, sources));
  return { runs, ms: runs * medianMs };
}

/** `54k`, `1.2M`, `830`: a row count in a few characters. */
export function compactCount(count: number): string {
  if (count < 1000) return String(count);
  if (count < 1_000_000) {
    const k = count / 1000;
    return `${k < 10 ? k.toFixed(1).replace(/\.0$/, "") : Math.round(k)}k`;
  }
  const m = count / 1_000_000;
  return `${m < 10 ? m.toFixed(1).replace(/\.0$/, "") : Math.round(m)}M`;
}
