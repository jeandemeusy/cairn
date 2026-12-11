'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

import { api, ApiError } from '../api';
import { runLimited, type RefreshTarget } from './refresh-plan';

/** Queries rerun at once: a dashboard's tiles must not flood its source. */
const CONCURRENCY = 3;

/**
 * "Refresh all" for a dashboard: asks first, since it reruns every stale or
 * failed tile's query on its data source, then runs them a few at a time and
 * tells the page when they are done so it reads the new results.
 */
export function RefreshAll({
  tiles,
  runs,
  onDone,
}: {
  tiles: number;
  runs: RefreshTarget[];
  onDone: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState<{ done: number } | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (asking && !node.open) {
      node.showModal();
      // The safe choice, not the first control: a stray Enter must not rerun
      // every tile.
      node.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    } else if (!asking && node.open) node.close();
  }, [asking]);

  const start = async () => {
    const queue = runs;
    setAsking(false);
    setProblem('');
    setProgress({ done: 0 });
    const failures = await runLimited(
      queue,
      CONCURRENCY,
      async ({ query, network }) => {
        await api(`/api/v1/queries/${query}/run`, {
          method: 'POST',
          body: { network },
        });
      },
      (done) => setProgress({ done }),
    );
    setProgress(null);
    if (failures.length) {
      const first = failures[0];
      setProblem(
        `${failures.length} of ${queue.length} failed: ${first.item.query} on ${first.item.network}, ${(first.error as ApiError).message}`,
      );
    }
    onDone();
  };

  if (tiles === 0 && !progress && !problem) return null;
  return (
    <>
      <button
        type="button"
        className="studio-button dashboard-refresh"
        disabled={progress !== null || tiles === 0}
        onClick={() => setAsking(true)}
      >
        <RefreshCw size={12} aria-hidden="true" />
        {progress
          ? `Refreshing ${progress.done}/${runs.length}…`
          : 'Refresh all'}
      </button>
      <output className="sr-only">
        {progress ? `Refreshing ${progress.done} of ${runs.length}` : ''}
      </output>
      {problem && (
        <span className="studio-error" role="alert">
          {problem}
        </span>
      )}
      <dialog
        ref={dialog}
        className="modal confirm-modal"
        aria-labelledby={titleId}
        onClose={() => setAsking(false)}
      >
        <div className="modal-head">
          <h2 id={titleId}>Refresh all</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={() => setAsking(false)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="modal-body">
          <p>
            This reruns {tiles} stale or failed {tiles === 1 ? 'tile' : 'tiles'}{' '}
            ({runs.length} {runs.length === 1 ? 'query' : 'queries'}, three at a
            time). It may slow this dashboard and the data source for a moment.
          </p>
          <div className="modal-actions">
            <button
              type="button"
              className="studio-button"
              data-initial-focus
              onClick={() => setAsking(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="studio-button primary"
              onClick={() => void start()}
            >
              Refresh
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
