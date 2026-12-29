'use client';

import { useEffect, useSyncExternalStore } from 'react';

import { api } from './api';

export type BundleUpdate = {
  name: string;
  source: string | null;
  state: 'current' | 'available' | 'unknown';
  error?: string;
};

const EVERY_MS = 30 * 60_000;

/**
 * Which imported bundles have a newer file, shared by the sidebar, Settings
 * and the bundles page: what the page finds, the badges show.
 */
let updates: BundleUpdate[] | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** `fresh` has the server look at the files again. */
export async function loadBundleUpdates(fresh: boolean): Promise<void> {
  const answer = await api<{ updates: BundleUpdate[] }>(
    `/api/v1/bundles/updates${fresh ? '' : '?recent=1'}`,
  );
  updates = answer.updates;
  for (const listener of listeners) listener();
}

/** Null until known, and for a reader. */
export function useBundleUpdates(enabled: boolean): BundleUpdate[] | null {
  const current = useSyncExternalStore(
    subscribe,
    () => updates,
    () => null,
  );
  return enabled ? current : null;
}

/** How many have one, read now and then while the page is visible. */
export function useBundleUpdateCount(enabled: boolean): number {
  useEffect(() => {
    if (!enabled) return;
    // A badge is not the place to say it could not be read.
    const load = () => {
      if (document.visibilityState === 'visible')
        loadBundleUpdates(false).catch(() => undefined);
    };
    load();
    const timer = setInterval(load, EVERY_MS);
    return () => clearInterval(timer);
  }, [enabled]);
  return (
    useBundleUpdates(enabled)?.filter((entry) => entry.state === 'available')
      .length ?? 0
  );
}

export const updatesText = (count: number): string =>
  count === 1 ? 'Update available' : `${count} updates available`;
