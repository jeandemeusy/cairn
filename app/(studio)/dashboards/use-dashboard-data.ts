'use client';

import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type { WidgetPayload } from '../../viz/widget-tile';
import { api, type ApiError } from '../api';
import { type DataResponse, type RunState, keepUnchanged } from './widget-data';

/**
 * A dashboard's data: the variables as chosen here, the widgets' payloads for
 * them, and which of its queries are running.
 *
 * `revision` and `username` only make the data be read again; `poke` is
 * bumped for the same reason when a run finishes.
 */
export function useDashboardData({
  slug,
  initialVars,
  revision,
  username,
  editing,
}: {
  slug: string;
  initialVars: Record<string, string>;
  revision: number;
  username: string;
  editing: boolean;
}) {
  // The variables as chosen here: shown at once, before any data for them
  // arrives. A key set to undefined was cleared, and falls back to its default.
  const [requested, setRequested] =
    useState<Record<string, string | undefined>>(initialVars);
  const requestedRef = useRef(requested);
  // Sets the variables and the ref that follows them in one step, so callers
  // reading the latest choice before a render see it.
  const setRequestedNow = useCallback(
    (next: Record<string, string | undefined>) => {
      requestedRef.current = next;
      setRequested(next);
    },
    [],
  );
  const [data, setData] = useState<DataResponse | null>(null);
  // Why the dashboard's data could not be read, for every tile to say so
  // rather than wait forever.
  const [dataError, setDataError] = useState<WidgetPayload | null>(null);
  // Which request the data on screen answers; while it differs from the one
  // asked for, the charts that read a changed variable say they are updating.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  // Bumped to read the data again without anything changing here: when one
  // of the dashboard's queries finishes a run.
  const [poke, setPoke] = useState(0);
  const [runs, setRuns] = useState<Map<string, RunState>>(() => new Map());
  const search = useMemo(() => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(requested))
      if (value) params.set(`v.${key}`, value);
    return params.toString();
  }, [requested]);

  const requestKey = `${search}|${revision}|${poke}|${username}`;
  useEffect(() => {
    const controller = new AbortController();
    api<DataResponse>(`/api/v1/dashboards/${slug}/data?${search}`, {
      signal: controller.signal,
    })
      .then((response) =>
        // A transition: the page stays responsive while the charts that
        // changed redraw, and a newer choice interrupts it.
        startTransition(() => {
          setData((previous) => keepUnchanged(previous, response));
          setDataError(null);
          setLoadedKey(requestKey);
        }),
      )
      .catch((error: Error) => {
        if (error.name === 'AbortError') return;
        setData(null);
        setDataError({
          state: 'error',
          error: {
            status: (error as ApiError).status ?? 500,
            message: error.message,
          },
        });
        setLoadedKey(requestKey);
      });
    return () => controller.abort();
  }, [slug, search, requestKey]);

  // Which of the dashboard's queries are running: asked every 20 seconds,
  // every 3 while one is, and the data read again when a run finishes.
  useEffect(() => {
    if (editing) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previous: Map<string, RunState> | null = null;
    const tick = async () => {
      let running = false;
      if (document.visibilityState === 'visible') {
        try {
          const { queries } = await api<{ queries: RunState[] }>(
            `/api/v1/dashboards/${slug}/status?${search}`,
          );
          if (!live) return;
          const next = new Map(queries.map((entry) => [entry.query, entry]));
          running = queries.some((entry) => entry.running);
          const finished =
            previous !== null &&
            queries.some(
              (entry) =>
                previous?.get(entry.query)?.finishedAt !== entry.finishedAt,
            );
          previous = next;
          setRuns(next);
          if (finished) setPoke((value) => value + 1);
        } catch {
          // Unreachable for a moment: ask again at the next tick.
        }
      }
      if (live) timer = setTimeout(() => void tick(), running ? 3_000 : 20_000);
    };
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [slug, search, editing]);

  return {
    requested,
    setRequestedNow,
    requestedRef,
    data,
    dataError,
    loadedKey,
    setPoke,
    runs,
    requestKey,
  };
}
