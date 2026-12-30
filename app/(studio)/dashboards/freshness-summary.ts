import { ago } from '../time';
import type { DataResponse } from './widget-data';

export type FreshnessSummary = {
  /** "Oldest result …", when any tile has a result. */
  oldest?: string;
  /** The failed tiles among those shown. */
  failed: string[];
  stale: number;
};

/** How fresh a dashboard's results are: the oldest, and which tiles failed or how many are stale. */
export function freshnessSummary(
  data: DataResponse | null,
  shown: ReadonlySet<string>,
): FreshnessSummary | undefined {
  const entries = data?.widgets ?? [];
  const networks = entries.flatMap((entry) =>
    entry.state === 'ok' ? entry.data.networks : [],
  );
  const oldest = networks
    .map((network) => network.finishedAt)
    .filter((at): at is string => Boolean(at))
    .sort()[0];
  const failed = entries
    .filter(
      (entry) =>
        shown.has(entry.id) &&
        (entry.state === 'error' ||
          (entry.state === 'ok' &&
            entry.data.networks.some(
              (network) =>
                network.status === 'failed' ||
                network.lastAttempt?.status === 'failed',
            ))),
    )
    .map((entry) => entry.id);
  const stale = entries.filter(
    (entry) =>
      entry.state === 'ok' &&
      entry.data.networks.some((network) => network.stale),
  ).length;
  return oldest || failed.length
    ? {
        ...(oldest ? { oldest: `Oldest result ${ago(oldest)}` } : {}),
        failed,
        stale,
      }
    : undefined;
}
