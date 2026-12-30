/** How long ago an instant was, briefly: `just now`, `5m ago`, `3h ago`, `2d ago`, `4mo ago`. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const seconds = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.round(minutes)}m ago`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)}h ago`;
  const days = hours / 24;
  if (days < 31) return `${Math.round(days)}d ago`;
  const months = days / 30.44;
  if (months < 12) return `${Math.round(months)}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

/** Run time added up: `48 s`, `27 min`, `3 h 12 min`, `2 d 4 h`. */
export function tookInAll(ms: number): string {
  if (ms < 1000) return ms > 0 ? 'under 1 s' : '0 s';
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const two = (big: number, bigUnit: string, small: number, unit: string) =>
    small ? `${big} ${bigUnit} ${small} ${unit}` : `${big} ${bigUnit}`;
  if (minutes < 1440)
    return two(Math.floor(minutes / 60), 'h', minutes % 60, 'min');
  const hours = Math.round(minutes / 60);
  return two(Math.floor(hours / 24), 'd', hours % 24, 'h');
}

/** A run's duration, briefly: `340 ms`, `2.4 s`, `1m 05s`. */
export function took(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

/** `3600` → "every hour", for a query's refresh schedule. */
export function every(seconds: number | null | undefined): string {
  if (!seconds) return 'not scheduled';
  if (seconds % 86_400 === 0)
    return seconds === 86_400 ? 'every day' : `every ${seconds / 86_400} days`;
  if (seconds % 3_600 === 0)
    return seconds === 3_600 ? 'every hour' : `every ${seconds / 3_600} hours`;
  if (seconds % 60 === 0)
    return seconds === 60 ? 'every minute' : `every ${seconds / 60} minutes`;
  return `every ${seconds} s`;
}
