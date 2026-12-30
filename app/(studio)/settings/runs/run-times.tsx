'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Database, List } from 'lucide-react';

import type { Options } from '@/lib/viz/config';
import { usePalette } from '../../../style';
import { VisualizationBody } from '../../../viz/visualization';
import { api, ApiError } from '../../api';
import { took, tookInAll } from '../../time';

export const WINDOWS = ['24h', '7d', '30d'] as const;
export type Window = (typeof WINDOWS)[number];

const WINDOW_LABEL: Record<Window, string> = {
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
};

type RunTime = {
  slug: string;
  title: string;
  runs: number;
  failures: number;
  medianMs: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  lastMs: number | null;
  limitMs: number;
  totalMs: number;
  scheduledMs: number;
};

export type Run = {
  id: string;
  slug: string;
  title: string;
  network: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'succeeded' | 'failed';
  trigger: string | null;
  error: string | null;
  durationMs: number | null;
  rowCount: string | null;
  limitMs: number;
};

/** Runs drawn for one query: the newest this many, in its window. */
const RUNS_DRAWN = 500;
const inUnit = (ms: number | null, divide: number) =>
  ms === null ? null : ms / divide;
const LIMIT_SERIES = 'Time limit';
const MEDIAN_SERIES = 'Median';
/**
 * The limit is drawn only once a run reaches this share of it. Below, it
 * would set the scale and flatten the runs into a line along the bottom;
 * the figures above the chart still say what it is.
 */
const LIMIT_SHOWN_FROM = 0.5;
const FAILED_COLOR = '#c2410c';



/**
 * How long stored runs take: every query's median and 95th percentile over a
 * window, slowest first, and one query's runs over time against its time
 * limit — so a slow query, or one getting slower, shows without reading rows.
 * The runs themselves are a click away, under All runs.
 */
export function RunTimes() {
  const [window, setWindow] = useState<Window>('7d');
  const [queries, setQueries] = useState<RunTime[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    api<{ queries: RunTime[] }>(`/api/v1/runs/times?window=${window}`)
      .then((result) => {
        if (!live) return;
        setError('');
        setQueries(result.queries);
      })
      .catch((failure: ApiError) => live && setError(failure.message));
    return () => {
      live = false;
    };
  }, [window]);

  // The slowest query until another is picked, and again when the picked
  // one ran nothing in the new window.
  const focus =
    queries?.find((query) => query.slug === selected) ?? queries?.[0] ?? null;

  const timed = useMemo(
    () => (queries ?? []).filter((query) => query.p95Ms !== null),
    [queries],
  );
  const total = (queries ?? []).reduce((sum, query) => sum + query.totalMs, 0);
  const scheduled = (queries ?? []).reduce(
    (sum, query) => sum + query.scheduledMs,
    0,
  );

  return (
    <section className="run-times">
      <div className="run-times-head">
        <h2>Run time</h2>
        <fieldset className="segmented">
          <legend className="sr-only">Window</legend>
          {WINDOWS.map((entry) => (
            <button
              key={entry}
              type="button"
              aria-pressed={entry === window}
              title={WINDOW_LABEL[entry]}
              onClick={() => {
                if (entry === window) return;
                setQueries(null);
                setWindow(entry);
              }}
            >
              {entry}
            </button>
          ))}
        </fieldset>
        <Link className="studio-button" href="/settings/runs/history">
          <List size={14} aria-hidden="true" /> All runs
        </Link>
        <Link className="studio-button" href="/settings/runs/stored">
          <Database size={14} aria-hidden="true" /> All stored data
        </Link>
      </div>
      <p className="studio-muted">
        How long stored and scheduled runs took, per query: median and 95th
        percentile over the window, slowest first, failed runs included. Pick a
        query to see its runs over time. Previews are not recorded.
      </p>
      {error && <p className="studio-error">{error}</p>}
      {!queries && !error && <p className="studio-muted">Loading…</p>}
      {total > 0 && (
        <p className="studio-muted run-times-total">
          <strong>{tookInAll(total)} of database time</strong> in the{' '}
          {WINDOW_LABEL[window].toLowerCase()},{' '}
          {Math.round((scheduled / total) * 100)}% of it for schedules.
        </p>
      )}
      {queries &&
        (timed.length === 0 ? (
          <p className="studio-muted">
            No runs recorded in the {WINDOW_LABEL[window].toLowerCase()}.
          </p>
        ) : (
          <>
            <div className="studio-card run-times-card">
              <RunTimeBars
                queries={timed}
                selected={focus?.slug ?? null}
                onPick={setSelected}
              />
            </div>
            {focus && (
              <QueryRuns
                key={`${focus.slug}:${window}`}
                query={focus}
                queries={queries}
                window={window}
                onPick={setSelected}
              />
            )}
          </>
        ))}
    </section>
  );
}

type Sort = 'slowest' | 'total' | 'runs' | 'failures';
const SORTS: Record<Sort, { label: string; order: (a: RunTime, b: RunTime) => number }> = {
  slowest: { label: 'Slowest', order: (a, b) => (b.p95Ms ?? 0) - (a.p95Ms ?? 0) },
  total: { label: 'Most time in all', order: (a, b) => b.totalMs - a.totalMs },
  runs: { label: 'Most runs', order: (a, b) => b.runs - a.runs },
  failures: {
    label: 'Most failures',
    order: (a, b) => b.failures - a.failures || (b.p95Ms ?? 0) - (a.p95Ms ?? 0),
  },
};
/** Rows drawn before the rest fold behind a button. */
const BARS_SHOWN = 10;

/**
 * Every query as one labelled row: a solid bar to its median, a pale
 * extension to its 95th percentile, on a scale with a few gridlines so the
 * lengths can be read, not just compared. A list rather than a chart with the
 * queries along an axis, where names stop fitting long before queries run out.
 * A query nearing its time limit says how near, in the colour of a warning.
 */
function RunTimeBars({
  queries,
  selected,
  onPick,
}: {
  queries: RunTime[];
  selected: string | null;
  onPick: (slug: string) => void;
}) {
  const palette = usePalette();
  const [sort, setSort] = useState<Sort>('slowest');
  const [all, setAll] = useState(false);
  const ordered = useMemo(
    () => [...queries].sort(SORTS[sort].order),
    [queries, sort],
  );
  const shown = all ? ordered : ordered.slice(0, BARS_SHOWN);
  // Sorted by the time all runs took, that is what the bars show.
  const inAll = sort === 'total';
  const sum = Math.max(1, queries.reduce((ms, query) => ms + query.totalMs, 0));
  const longest = Math.max(
    1,
    ...queries.map((query) => (inAll ? query.totalMs : (query.p95Ms ?? 0))),
  );
  const at = (ms: number | null) => `${Math.min(100, ((ms ?? 0) / longest) * 100)}%`;
  const solid = {
    background: palette.accent,
    border: palette.barStroke
      ? `${palette.barStrokeWidth}px solid ${palette.barStroke}`
      : undefined,
  };
  const range = {
    background: `color-mix(in srgb, ${palette.accent2} 38%, transparent)`,
    borderRight: `2px solid ${palette.accent2}`,
  };
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((share) => share * longest);
  return (
    <>
      <div className="run-bars-head">
        <p className="run-bars-legend">
          <span>
            <i style={solid} /> {inAll ? 'All runs together' : 'Median'}
          </span>
          {!inAll && (
            <span>
              <i style={range} /> Up to the 95th percentile
            </span>
          )}
        </p>
        <fieldset className="segmented">
          <legend className="sr-only">Sort</legend>
          {(Object.keys(SORTS) as Sort[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === sort}
              onClick={() => setSort(key)}
            >
              {SORTS[key].label}
            </button>
          ))}
        </fieldset>
      </div>
      <ol className="run-bars">
        {shown.map((query) => {
          const share = (query.p95Ms ?? 0) / query.limitMs;
          return (
            <li key={query.slug}>
              <button
                type="button"
                className="run-bar"
                aria-pressed={query.slug === selected}
                onClick={() => onPick(query.slug)}
              >
                <span className="run-bar-name" title={query.slug}>
                  {query.title}
                  <small>
                    {query.runs} run{query.runs === 1 ? '' : 's'}
                  </small>
                </span>
                <span className="run-bar-track" aria-hidden="true">
                  {!inAll && (
                    <i
                      className="run-bar-range"
                      style={{ width: at(query.p95Ms), ...range }}
                    />
                  )}
                  <i
                    className="run-bar-median"
                    style={{
                      width: at(inAll ? query.totalMs : query.medianMs),
                      ...solid,
                    }}
                  />
                </span>
                <span className="run-bar-value">
                  <strong>
                    {inAll ? tookInAll(query.totalMs) : took(query.medianMs)}
                  </strong>
                  <small>
                    {inAll
                      ? `${Math.round((query.totalMs / sum) * 100)}% of all`
                      : `95th ${took(query.p95Ms)}`}
                  </small>
                  {!inAll && share >= 0.25 && (
                    <small className="run-bar-limit">
                      {Math.round(share * 100)}% of limit
                    </small>
                  )}
                  {query.failures > 0 && (
                    <small className="run-bar-failed">
                      {query.failures} failed
                    </small>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="run-bars-axis" aria-hidden="true">
        <span />
        <span className="run-bars-ticks">
          {ticks.map((ms, index) => (
            <span key={index}>{index === 0 ? '0' : inAll ? tookInAll(ms) : took(ms)}</span>
          ))}
        </span>
        <span />
      </div>
      {ordered.length > BARS_SHOWN && (
        <button
          type="button"
          className="health-more"
          onClick={() => setAll(!all)}
        >
          {all ? 'Show fewer' : `Show all ${ordered.length} queries`}
        </button>
      )}
    </>
  );
}

/**
 * One query's runs over the window: a line per data source, failed runs as
 * bars, and its time limit as a line once runs come near it.
 */
function QueryRuns({
  query,
  queries,
  window,
  onPick,
}: {
  query: RunTime;
  queries: RunTime[];
  window: Window;
  onPick: (slug: string) => void;
}) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    const params = new URLSearchParams({
      query: query.slug,
      window,
      limit: String(RUNS_DRAWN),
    });
    api<{ runs: Run[]; next: string | null }>(`/api/v1/runs/history?${params}`)
      .then((result) => {
        if (!live) return;
        setRuns(result.runs.filter((run) => run.durationMs !== null));
        setMore(result.next !== null);
      })
      .catch((failure: ApiError) => live && setError(failure.message));
    return () => {
      live = false;
    };
  }, [query.slug, window]);

  // Sub-second runs are drawn in milliseconds: on a seconds axis they are
  // 0.1, 0.1, 0 ticks. The time limit joins the scale only when it is drawn.
  const unit = useMemo(() => {
    const slowest = Math.max(0, ...(runs ?? []).map((run) => run.durationMs ?? 0));
    const reach = (runs ?? []).some(
      (run) => (run.durationMs ?? 0) >= run.limitMs * LIMIT_SHOWN_FROM,
    )
      ? Math.max(slowest, query.limitMs)
      : slowest;
    return reach < 1000
      ? { divide: 1, title: 'Milliseconds' }
      : { divide: 1000, title: 'Seconds' };
  }, [runs, query.limitMs]);
  const sources = useMemo(
    () => [...new Set((runs ?? []).map((run) => run.network))].sort(),
    [runs],
  );
  const several = sources.length > 1;
  // Long form: one row per run, under its source (and whether it failed),
  // and, when runs come near it, one per run for the limit, drawn as a line.
  const rows = useMemo(() => {
    const nearLimit = (runs ?? []).some(
      (run) => (run.durationMs ?? 0) >= run.limitMs * LIMIT_SHOWN_FROM,
    );
    const label = (run: Run) =>
      run.status === 'failed'
        ? several
          ? `${run.network} · failed`
          : 'Failed'
        : several
          ? run.network
          : 'Run';
    const ordered = [...(runs ?? [])].sort((a, b) =>
      a.startedAt.localeCompare(b.startedAt),
    );
    // The median as a level across the whole window, so a run can be read as
    // faster or slower than usual without doing the sum.
    const level =
      ordered.length > 1 && query.medianMs !== null
        ? [ordered[0], ordered[ordered.length - 1]].map((run) => [
            run.startedAt,
            MEDIAN_SERIES,
            inUnit(query.medianMs, unit.divide),
          ])
        : [];
    return [
      ...level,
      ...ordered.flatMap((run) => [
        [run.startedAt, label(run), inUnit(run.durationMs, unit.divide)],
        ...(nearLimit
          ? [[run.startedAt, LIMIT_SERIES, inUnit(run.limitMs, unit.divide)]]
          : []),
      ]),
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  }, [runs, several, query.medianMs, unit.divide]);
  const options = useMemo<Options>(() => {
    const failed = several
      ? sources.map((source) => `${source} · failed`)
      : ['Failed'];
    return {
      format: 'decimal',
      legend: several || (runs ?? []).length > 1,
      seriesOrder: 'rows',
      yAxis: { title: unit.title },
      series: {
        [LIMIT_SERIES]: { mark: 'line' },
        [MEDIAN_SERIES]: { mark: 'line' },
        ...Object.fromEntries(
          failed.map((key) => [key, { color: FAILED_COLOR, mark: 'bar' }]),
        ),
      },
    };
  }, [several, sources, runs, unit.title]);

  return (
    <div className="studio-card run-times-card">
      <div className="run-times-query">
        <label>
          <span className="sr-only">Query</span>
          <select
            className="studio-input"
            value={query.slug}
            onChange={(event) => onPick(event.target.value)}
          >
            {queries.map((entry) => (
              <option key={entry.slug} value={entry.slug}>
                {entry.title}
              </option>
            ))}
          </select>
        </label>
        <Link href={`/queries/${query.slug}`}>Open query</Link>
      </div>
      <dl className="run-figures">
        <div>
          <dt>Runs</dt>
          <dd>
            {query.runs}
            {query.failures > 0 && (
              <small className="run-bar-failed"> {query.failures} failed</small>
            )}
          </dd>
        </div>
        <div>
          <dt>Median</dt>
          <dd>{took(query.medianMs) || '—'}</dd>
        </div>
        <div>
          <dt>95th percentile</dt>
          <dd>{took(query.p95Ms) || '—'}</dd>
        </div>
        <div>
          <dt>Slowest</dt>
          <dd>{took(query.maxMs) || '—'}</dd>
        </div>
        <div>
          <dt>All runs</dt>
          <dd>{tookInAll(query.totalMs)}</dd>
        </div>
        <div>
          <dt>Time limit</dt>
          <dd>{took(query.limitMs)}</dd>
        </div>
      </dl>
      {more && (
        <p className="studio-muted run-times-note">
          The newest {RUNS_DRAWN} runs are drawn.
        </p>
      )}
      {error && <p className="studio-error">{error}</p>}
      {!runs && !error && <p className="studio-muted">Loading…</p>}
      {runs && (
        <VisualizationBody
          type="line"
          encoding={{ x: 'started', y: ['seconds'], series: 'series' }}
          options={options}
          columns={[
            { name: 'started', type: 'timestamptz' },
            { name: 'series', type: 'text' },
            { name: 'seconds', type: 'float' },
          ]}
          rows={rows}
          height={260}
        />
      )}
    </div>
  );
}
