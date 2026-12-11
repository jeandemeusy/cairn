'use client';

import { Copy, Play, RefreshCw, Square } from 'lucide-react';

import type { ApiError, ResultPage } from '../api';
import { ResultsTable } from '../results-table';
import { ChartSuggestion } from './chart-suggestion';
import { ErrorBox } from './error-box';
import type { Suggestion } from '@/lib/viz/suggest';
import { when } from './workbench-draft';

const STALE_HINT =
  'The query, or a fragment it uses, changed after this result was stored. Run it again to refresh it.';

/** The rows kept from the last stored run, with the state of each data source's run. */
export function StoredResult({
  stored,
  storedError,
  storeError,
  editor,
  canRun,
  storing,
  storedRunning,
  cancelling,
  onCancel,
  onStore,
  onReload,
  sqlDirty,
  slug,
  refreshSeconds,
  visibility,
  network,
  publicUrl,
  onChart,
}: {
  stored: ResultPage | null;
  storedError: ApiError | null;
  storeError: ApiError | null;
  editor: boolean;
  /** The query may be run and stored: it is not archived. */
  canRun: boolean;
  storing: boolean;
  storedRunning: boolean;
  cancelling: boolean;
  onCancel: () => void;
  onStore: () => void;
  onReload: () => void;
  sqlDirty: boolean;
  slug: string;
  refreshSeconds: number | null;
  visibility: string;
  network: string;
  publicUrl: string | null;
  onChart: (suggestion: Suggestion) => void;
}) {
  return (
    <>
      <div className="stored-head">
        {stored?.networks.map((entry) => (
          <span
            key={entry.id}
            className={`badge ${entry.status}${entry.stale ? ' warn' : ''}`}
            title={
              [entry.stale ? STALE_HINT : null, entry.lastAttempt?.error]
                .filter(Boolean)
                .join(' — ') || undefined
            }
          >
            {entry.id}: {entry.status}
            {entry.status === 'ready' &&
              ` · ${entry.rowCount?.toLocaleString()} rows · ${when(entry.finishedAt)}`}
            {entry.stale && ' · stale'}
            {entry.lastAttempt?.status === 'failed' && ` · last run failed`}
          </span>
        ))}
        <span className="results-spacer" />
        <button
          type="button"
          className="studio-button"
          onClick={() => onReload()}
        >
          <RefreshCw size={13} aria-hidden="true" /> Reload
        </button>
        {editor &&
          canRun &&
          (storing || storedRunning ? (
            <button
              type="button"
              className="studio-button cancel-run"
              disabled={cancelling}
              title="Stop every run of this query in progress"
              onClick={() => onCancel()}
            >
              <Square size={11} aria-hidden="true" fill="currentColor" />
              {cancelling ? 'Cancelling…' : 'Cancel run'}
            </button>
          ) : (
            <button
              type="button"
              className="studio-button primary"
              disabled={sqlDirty}
              title={
                sqlDirty
                  ? 'Save first: stored results come from saved versions'
                  : undefined
              }
              onClick={() => onStore()}
            >
              <Play size={13} aria-hidden="true" />
              Run and store now
            </button>
          ))}
      </div>
      {stored?.networks.some((entry) => entry.lastAttempt?.error) && (
        <ul className="attempt-errors">
          {stored.networks
            .filter((entry) => entry.lastAttempt?.error)
            .map((entry) => (
              <li key={entry.id} className="studio-error">
                {entry.id}: {entry.lastAttempt?.error}
              </li>
            ))}
        </ul>
      )}
      <ErrorBox error={storeError} />
      <ErrorBox error={storedError} />
      {stored && stored.columns.length > 0 && (
        <ResultsTable
          columns={stored.columns}
          rows={stored.rows}
          name={`${slug}-v${stored.version}`}
        />
      )}
      {editor && stored && stored.columns.length > 0 && (
        <ChartSuggestion
          columns={stored.columns}
          rowCount={stored.rows.length}
          onPick={onChart}
        />
      )}
      {stored && !stored.columns.length && (
        <p className="studio-muted">
          Nothing stored yet for these parameters.
          {refreshSeconds
            ? ' The scheduler will run it shortly.'
            : editor
              ? ' Run and store it, or set a refresh interval.'
              : ''}
        </p>
      )}
      {publicUrl && visibility !== 'private' && (
        <p className="studio-muted api-hint">
          JSON:{' '}
          <code>
            {publicUrl}?network={network}
          </code>
          <button
            type="button"
            className="studio-icon-button"
            aria-label="Copy the API address"
            onClick={() =>
              void navigator.clipboard?.writeText(
                `${window.location.origin}${publicUrl}?network=${network}`,
              )
            }
          >
            <Copy size={12} aria-hidden="true" />
          </button>
        </p>
      )}
    </>
  );
}
