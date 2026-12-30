'use client';

import { useEffect, useState } from 'react';

import { api } from './api';

export type Failing = {
  slug: string;
  title: string;
  kind: 'query' | 'fragment';
  network: string;
  error: string | null;
};

const EVERY_MS = 60_000;
const NONE: Failing[] = [];

/**
 * What keeps failing, read again every minute while the page is visible. Empty
 * for a reader, and while it cannot be read: a badge is not the place to say so.
 */
export function useFailing(enabled: boolean): Failing[] {
  return useFailingRead(enabled) ?? NONE;
}

/** The same, `undefined` until it has been read or has failed to be. */
export function useFailingRead(enabled: boolean): Failing[] | undefined {
  const [failing, setFailing] = useState<Failing[]>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      api<{ failing: Failing[] }>('/api/v1/runs/failing')
        .then((result) => live && setFailing(result.failing))
        // Read, with nothing to show: whoever waits for it can go on.
        .catch(() => live && setFailing((current) => current ?? NONE));
    };
    load();
    const timer = setInterval(load, EVERY_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [enabled]);
  return enabled ? failing : undefined;
}

/** "2 queries and 1 fragment", each counted once however many its sources. */
export function countKinds(
  entries: ReadonlyArray<Pick<Failing, 'slug' | 'kind'>>,
): string {
  const count = (kind: Failing['kind']) =>
    new Set(
      entries.filter((entry) => entry.kind === kind).map((entry) => entry.slug),
    ).size;
  const queries = count('query');
  const fragments = count('fragment');
  return [
    queries > 0 && `${queries} ${queries === 1 ? 'query' : 'queries'}`,
    fragments > 0 && `${fragments} ${fragments === 1 ? 'fragment' : 'fragments'}`,
  ]
    .filter(Boolean)
    .join(' and ');
}

/** What a badge says: how many keep failing, and which kinds, in words. */
export function useFailingBadge(enabled: boolean): {
  count: number;
  text: string;
} {
  const failing = useFailing(enabled);
  return {
    count: new Set(failing.map((entry) => entry.slug)).size,
    text: `Failing: ${countKinds(failing)}`,
  };
}
