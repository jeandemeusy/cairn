import 'server-only';

import { addressBucket, clientIp } from '../auth/session';
import { HttpError } from './errors';

/**
 * A per-address budget for what anyone may ask without signing in.
 *
 * Reading a dashboard is cheap for the app, but not free: each request reads
 * stored results, and a chart whose variables were never seen before is
 * computed afresh. Without a limit, one client varying a text variable could
 * keep the app database busy for everyone. Each replica counts on its own, in
 * memory, over a sliding minute: CAIRN_READ_RATE_LIMIT requests per address
 * (300 by default — a dashboard page makes a handful, then polls every 20 s).
 * Signed-in editors are not counted; viewers and API tokens are, per account.
 * An address the proxy did not report (see clientIp) shares one bucket with
 * every other such caller, with ten times the budget.
 */

const WINDOW_MS = 60_000;
const MAX_TRACKED = 20_000;

let warnedUnknown = false;

const hits = new Map<string, number[]>();

function budget(): number {
  const value = Number.parseInt(process.env.CAIRN_READ_RATE_LIMIT ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : 300;
}

/**
 * Requests this process built itself for a caller whose address it already
 * counted (the /mcp endpoint's in-process reads). Membership is by object
 * identity, so nothing a client sends, a header or otherwise, can put a
 * request in it.
 */
const counted = new WeakSet<Request>();

/** Says `request` stands for a call already counted against its address. */
export function markCounted(request: Request): void {
  counted.add(request);
}

/** Counts one request from the caller's address; 429 once over budget. */
export function limitReader(request: Request): void {
  if (counted.has(request)) return;
  const address = clientIp(request);
  if (address === 'unknown') {
    // Every such caller shares this bucket, so it gets ten times the budget.
    if (!warnedUnknown) {
      warnedUnknown = true;
      console.warn(
        'The client address is unknown (see CAIRN_TRUSTED_PROXIES): all such callers share one read budget.',
      );
    }
    limitKey('unknown', budget() * 10);
    return;
  }
  limitKey(addressBucket(address));
}

/**
 * Counts one read by a signed-in viewer, or by any account acting through an
 * API token, under the account's id (a session editor has no limit).
 */
export function limitUser(request: Request, userId: string): void {
  if (counted.has(request)) return;
  limitKey(`user:${userId}`);
}

/**
 * Counts one request under any key, with the same budget and window as an
 * address, unless `max` sets a smaller one. The key is kept in memory, so it
 * must not be a secret.
 */
export function limitKey(address: string, max = budget()): void {
  const now = Date.now();
  const recent = (hits.get(address) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= max) {
    hits.set(address, recent);
    const retry = Math.ceil((WINDOW_MS - (now - recent[0])) / 1000);
    throw new HttpError(429, 'Too many requests. Try again in a minute.', {
      headers: { 'retry-after': String(Math.max(1, retry)) },
    });
  }
  recent.push(now);
  // Re-inserted last, so the map's order is oldest activity first.
  hits.delete(address);
  hits.set(address, recent);
  while (hits.size > MAX_TRACKED) {
    const oldest = hits.keys().next();
    if (oldest.done) break;
    hits.delete(oldest.value);
  }
}

/**
 * Counts one attempt to spend an account link from the caller's address.
 *
 * Spending a link hashes a password, which costs the server real CPU and
 * memory, so it gets its own, much smaller budget than a read: 10 per address
 * per minute, enough for someone who mistypes a few times. Unlike `limitReader`,
 * an address the proxy did not report is not limited.
 */
export function limitLinkAccept(request: Request): void {
  const address = clientIp(request);
  if (address === 'unknown') return;
  limitKey(`accept:${addressBucket(address)}`, 10);
}

/**
 * Counts one opening of a dashboard from the caller's address: 10 a minute,
 * enough for people behind one address, too few to make up a figure quickly.
 */
export function limitOpens(request: Request, dashboardId: string): void {
  const address = clientIp(request);
  const key = address === 'unknown' ? address : addressBucket(address);
  limitKey(`open:${dashboardId}:${key}`, 10);
}

/**
 * Counts one password change by an account: 10 a minute. A correct current
 * password is no failed login, yet each change hashes twice.
 */
export function limitPasswordChange(userId: string): void {
  limitKey(`password:${userId}`, 10);
}

/** Forgets every count. Tests only. */
export function resetReadLimits(): void {
  hits.clear();
  warnedUnknown = false;
}
