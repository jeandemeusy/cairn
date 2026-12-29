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
  const [failing, setFailing] = useState<Failing[]>(NONE);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      api<{ failing: Failing[] }>('/api/v1/runs/failing')
        .then((result) => live && setFailing(result.failing))
        .catch(() => undefined);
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
  return enabled ? failing : NONE;
}

/** How many queries keep failing, each counted once however many sources. */
export function useFailingCount(enabled: boolean): number {
  return new Set(useFailing(enabled).map((entry) => entry.slug)).size;
}

/** The count in words: "3 queries keep failing". */
export const failingText = (count: number): string =>
  `${count} ${count === 1 ? 'query keeps' : 'queries keep'} failing`;
