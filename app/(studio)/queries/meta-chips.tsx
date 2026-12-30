'use client';

import Link from 'next/link';
import {
  Clock,
  GitFork,
  Globe,
  Layers,
  Lock,
  Puzzle,
  Shapes,
  Timer,
} from 'lucide-react';

import type {
  Combine,
  Kind,
  QueryRecord,
  ResultPage,
  Visibility,
} from '../api';
import { ago, took, tookInAll } from '../time';
import { when, type Draft } from './workbench-draft';

const REFRESH_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: 'Not scheduled', value: null },
  { label: 'Every minute', value: 60 },
  { label: 'Every 5 minutes', value: 300 },
  { label: 'Every 15 minutes', value: 900 },
  { label: 'Hourly', value: 3_600 },
  { label: 'Every 6 hours', value: 21_600 },
  { label: 'Daily', value: 86_400 },
];

export type DraftUpdate = <K extends keyof Draft>(
  key: K,
  value: Draft[K],
) => void;

/** The chips under a query's title: slug, kind, who sees it, schedule, last run. */
export function MetaChips({
  creating,
  draft,
  update,
  onSlugTyped,
  readOnly,
  isFragment,
  query,
  lastRun,
  runFailed,
  runStale,
  onShowStored,
  scheduleCost,
}: {
  creating: boolean;
  draft: Draft;
  update: DraftUpdate;
  /** The slug was typed by hand: it no longer follows the title. */
  onSlugTyped: () => void;
  readOnly: boolean;
  isFragment: boolean;
  query: QueryRecord | null;
  lastRun: ResultPage['networks'][number] | undefined;
  runFailed: boolean | undefined;
  runStale: boolean | undefined;
  onShowStored: () => void;
  /** What the chosen schedule comes to in a day, once runs tell. */
  scheduleCost: { runs: number; ms: number } | null;
}) {
  return (
    <div className="meta-chips">
      {creating ? (
        <>
          <label className="inline-field">
            <span>/queries/</span>
            <input
              value={draft.slug}
              aria-label="Slug"
              placeholder="slug"
              onChange={(event) => {
                onSlugTyped();
                update('slug', event.target.value);
              }}
            />
          </label>
          <label className="chip">
            <Shapes size={13} aria-hidden="true" />
            <select
              value={draft.kind}
              aria-label="Kind"
              onChange={(event) => {
                const kind = event.target.value as Kind;
                update('kind', kind);
                if (kind === 'fragment') update('refreshSeconds', null);
              }}
            >
              <option value="query">Query</option>
              <option value="fragment">Fragment</option>
            </select>
          </label>
        </>
      ) : (
        <>
          <code className="chip mono" title="Slug">
            {draft.slug}
          </code>
          {isFragment && (
            <span className="chip">
              <Puzzle size={13} aria-hidden="true" /> Fragment
            </span>
          )}
        </>
      )}
      <label className="chip" title="Who can see it">
        {draft.visibility === 'private' ? (
          <Lock size={13} aria-hidden="true" />
        ) : (
          <Globe size={13} aria-hidden="true" />
        )}
        <select
          value={draft.visibility}
          disabled={readOnly}
          aria-label="Visibility"
          onChange={(event) =>
            update('visibility', event.target.value as Visibility)
          }
        >
          <option value="private">Private</option>
          <option value="unlisted">Unlisted</option>
          <option value="public">Public</option>
        </select>
      </label>
      <label
        className="chip"
        title={
          draft.kind === 'fragment'
            ? 'Store its rows and refresh them this often; queries that use it then read the stored rows'
            : 'Scheduled refresh'
        }
      >
        <Timer size={13} aria-hidden="true" />
        <select
          value={draft.refreshSeconds ?? ''}
          disabled={readOnly}
          aria-label="Refresh"
          onChange={(event) =>
            update(
              'refreshSeconds',
              event.target.value ? Number(event.target.value) : null,
            )
          }
        >
          {REFRESH_OPTIONS.map((option) => (
            <option key={option.label} value={option.value ?? ''}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {scheduleCost && (
        <span
          className="chip quiet"
          title={`On this schedule: ${scheduleCost.runs.toLocaleString()} runs a day over all its data sources, at its usual run time.`}
        >
          ~{tookInAll(scheduleCost.ms)} of database time a day
        </span>
      )}
      {draft.kind === 'query' && (
        <>
          <label
            className="chip"
            title="With every data source selected: stack their rows, or show it per source only"
          >
            <Layers size={13} aria-hidden="true" />
            <select
              value={draft.combine}
              disabled={readOnly}
              aria-label="All data sources"
              onChange={(event) =>
                update('combine', event.target.value as Combine)
              }
            >
              <option value="concat">All sources: stacked</option>
              <option value="hidden">Per source only</option>
            </select>
          </label>
        </>
      )}
      {lastRun && (
        <button
          type="button"
          className={`chip status ${runFailed ? 'failed' : runStale ? 'stale' : 'fresh'}`}
          title={`${runFailed ? 'The last run failed' : runStale ? 'Stale: its inputs changed since' : 'Up to date'} · finished ${when(lastRun.finishedAt)}`}
          onClick={() => {
            onShowStored();
          }}
        >
          <Clock size={13} aria-hidden="true" />
          Last run {ago(lastRun.finishedAt)}
          {lastRun.durationMs !== null && ` in ${took(lastRun.durationMs)}`}
        </button>
      )}
      {query?.current && !query.builtin && (
        <span
          className="chip quiet"
          title={`Saved ${when(query.current.createdAt)}`}
        >
          v{query.current.version}
          {query.current.createdBy && ` · ${query.current.createdBy}`}
          {` · ${ago(query.current.createdAt)}`}
        </span>
      )}
      {query?.forkedFrom && (
        <Link className="chip quiet" href={`/queries/${query.forkedFrom}`}>
          <GitFork size={13} aria-hidden="true" /> {query.forkedFrom}
        </Link>
      )}
      {query?.archivedAt && <span className="chip warn">Archived</span>}
      {query?.builtin && (
        <span
          className="chip quiet"
          title="Comes with Cairn. Fork it to make a copy you can change."
        >
          Built in
        </span>
      )}
    </div>
  );
}
