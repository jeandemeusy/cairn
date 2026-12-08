import { createHash } from 'node:crypto';

const DEFAULT_SECONDS = 600;

/** CAIRN_CHART_CACHE_SECONDS in milliseconds; invalid or zero falls back to 10 minutes. */
export function chartCacheTtlMs(): number {
  const value = Number.parseInt(
    process.env.CAIRN_CHART_CACHE_SECONDS ?? '',
    10,
  );
  return (Number.isFinite(value) && value > 0 ? value : DEFAULT_SECONDS) * 1000;
}

export function isFresh(at: number, now = Date.now()): boolean {
  return now - at < chartCacheTtlMs();
}

/** Cache key: includes the result tables read, so a refreshed result misses. */
export function chartCacheKey(parts: {
  config: unknown;
  tables: string[];
  vars: unknown;
  multi: unknown;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify([parts.config, parts.tables, parts.vars, parts.multi]),
    )
    .digest('hex');
}
