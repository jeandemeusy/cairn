/** How a query's refresh schedule is worded in the Data view. */

/** A schedule's interval, briefly: `15 min`, `2 h`, `1 d`. */
export function interval(seconds: number): string {
  if (seconds % 86_400 === 0) return `${seconds / 86_400} d`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600} h`;
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

/** How far ahead an instant is, briefly: `in 5m`, `in 3h`, `in 2d`. */
function span(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `in ${minutes}m`;
  const hours = minutes / 60;
  if (hours < 24) return `in ${Math.round(hours)}h`;
  return `in ${Math.round(hours / 24)}d`;
}

/**
 * When a query is next refreshed: the last refresh plus its interval. A query
 * without a schedule is only refreshed when an editor runs it.
 */
export function nextRefresh(
  lastRefresh: string | null,
  refreshSeconds: number | null,
  now = Date.now(),
): string {
  if (!refreshSeconds) return 'On demand';
  const every = `every ${interval(refreshSeconds)}`;
  if (!lastRefresh) return `Scheduled, ${every}`;
  const due = new Date(lastRefresh).getTime() + refreshSeconds * 1000;
  return due <= now ? `Due now, ${every}` : `${span(due - now)}, ${every}`;
}
