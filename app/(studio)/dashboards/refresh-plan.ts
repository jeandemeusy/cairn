/**
 * Which stored results a dashboard's "Refresh all" reruns, and how: the
 * tiles whose result is stale or whose last run failed, one run per query and
 * data source however many tiles share it.
 */

export type RefreshTarget = { query: string; network: string };

type Entry = {
  id: string;
  state: string;
  data?: {
    networks: Array<{
      id: string;
      stale: boolean;
      status: string;
      lastAttempt: { status: string } | null;
    }>;
  };
};

export function refreshPlan(
  widgets: Array<{ id: string; visualization: { query: string } | null }>,
  entries: Entry[],
): { tiles: number; runs: RefreshTarget[] } {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const runs = new Map<string, RefreshTarget>();
  let tiles = 0;
  for (const widget of widgets) {
    const entry = byId.get(widget.id);
    if (!widget.visualization || entry?.state !== 'ok' || !entry.data) continue;
    const behind = entry.data.networks.filter(
      (network) =>
        network.stale ||
        network.status === 'failed' ||
        network.lastAttempt?.status === 'failed',
    );
    if (!behind.length) continue;
    tiles += 1;
    for (const network of behind) {
      const target = { query: widget.visualization.query, network: network.id };
      runs.set(`${target.query}\0${target.network}`, target);
    }
  }
  return { tiles, runs: [...runs.values()] };
}

/**
 * Runs `work` over the items with at most `limit` in flight, and resolves when
 * all are done. One failing item does not stop the others: its error is kept.
 */
export async function runLimited<T>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<void>,
  onSettled?: (done: number) => void,
): Promise<Array<{ item: T; error: Error }>> {
  const failures: Array<{ item: T; error: Error }> = [];
  let next = 0;
  let done = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        await work(item);
      } catch (error) {
        failures.push({ item, error: error as Error });
      }
      onSettled?.(++done);
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane),
  );
  return failures;
}
