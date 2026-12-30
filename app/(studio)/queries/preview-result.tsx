'use client';

import type { ApiError, Preview } from '../api';
import { ChartSuggestion } from './chart-suggestion';
import { ErrorBox } from './error-box';
import { QueryPlan } from './query-plan';
import { ResultsTable } from '../results-table';
import type { SqlPosition } from '@/lib/query/origin';
import type { Suggestion } from '@/lib/viz/suggest';

/** What a run of the SQL as it is now returned: rows or a plan, or why not. */
export function PreviewResult({
  preview,
  previewError,
  errorPosition,
  onErrorPosition,
  previewOf,
  name,
  canChart,
  onChart,
  running,
  cancelled,
}: {
  preview: Preview | null;
  previewError: ApiError | null;
  /** Where in the editor's SQL the error is, while that SQL is still there. */
  errorPosition: SqlPosition | null;
  onErrorPosition: () => void;
  previewOf: { explain: 'plan' | 'analyze' | null; selection: boolean };
  name: string;
  /** An editor may chart this query's stored result. */
  canChart: boolean;
  onChart: (suggestion: Suggestion) => void;
  running: boolean;
  cancelled: boolean;
}) {
  return (
    <>
      <ErrorBox
        error={previewError}
        position={errorPosition}
        onGo={onErrorPosition}
      />
      {preview && previewOf.explain && (
        <QueryPlan
          preview={preview}
          analyze={previewOf.explain === 'analyze'}
          selection={previewOf.selection}
        />
      )}
      {preview && !previewOf.explain && (
        <ResultsTable
          columns={preview.columns}
          rows={preview.rows}
          name={name}
          footer={
            <>
              {previewOf.selection && (
                <span className="badge">Selection only</span>
              )}
              {preview.truncated && (
                <span className="badge warn">
                  First {preview.rowCount.toLocaleString()} rows
                </span>
              )}
              {preview.networks.map((entry) => (
                <span
                  key={entry.id}
                  className={`badge${entry.error ? ' warn' : ''}`}
                  title={entry.error}
                >
                  {entry.id}:{' '}
                  {entry.error
                    ? 'failed'
                    : `${entry.rowCount.toLocaleString()} in ${entry.durationMs} ms`}
                </span>
              ))}
            </>
          }
        />
      )}
      {canChart && preview && !previewOf.explain && (
        <ChartSuggestion
          columns={preview.columns}
          rowCount={preview.rowCount}
          onPick={onChart}
        />
      )}
      {!preview && !previewError && (
        <p className="studio-muted">
          {running
            ? 'Running…'
            : cancelled
              ? 'Run cancelled.'
              : 'Run the SQL to preview up to 10,000 rows. Nothing is stored.'}
        </p>
      )}
    </>
  );
}
