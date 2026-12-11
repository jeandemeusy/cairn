import { ago } from '../time';
import type { DataResponse } from './widget-data';

/** One line on how fresh a dashboard's results are: the oldest, and how many failed or are stale. */
export function freshnessSummary(
  data: DataResponse | null,
): string | undefined {
  const entries = data?.widgets ?? [];
  const networks = entries.flatMap((entry) =>
    entry.state === 'ok' ? entry.data.networks : [],
  );
  const oldest = networks
    .map((network) => network.finishedAt)
    .filter((at): at is string => Boolean(at))
    .sort()[0];
  const failed = entries.filter(
    (entry) =>
      entry.state === 'error' ||
      (entry.state === 'ok' &&
        entry.data.networks.some(
          (network) =>
            network.status === 'failed' ||
            network.lastAttempt?.status === 'failed',
        )),
  ).length;
  const stale = entries.filter(
    (entry) =>
      entry.state === 'ok' &&
      entry.data.networks.some((network) => network.stale),
  ).length;
  return oldest
    ? [
        `Oldest result ${ago(oldest)}`,
        failed ? `${failed} failed` : '',
        stale ? `${stale} stale` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined;
}
