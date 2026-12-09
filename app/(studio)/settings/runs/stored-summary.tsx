'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Database } from 'lucide-react';

import { api } from '../../api';
import { summarize, type StoredEntry } from './stored-matrix';

/**
 * Stored data in a line, with the failures counted, and the way to the full
 * list: it is one row per query and long on a deployment with many sources.
 */
export function StoredSummary({ enabled }: { enabled: boolean }) {
  const [entries, setEntries] = useState<StoredEntry[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api<{ stored: StoredEntry[] }>('/api/v1/runs/stored')
      .then((result) => live && setEntries(result.stored))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled]);

  if (!enabled) return null;
  const summary = entries ? summarize(entries) : null;
  return (
    <section className="stored-summary">
      <div className="stored-summary-head">
        <h2>Stored data</h2>
        <Link className="studio-button" href="/settings/runs/stored">
          <Database size={14} aria-hidden="true" /> All stored data
        </Link>
      </div>
      <p className="studio-muted">
        Rows kept for scheduled fragments and queries.
        {summary &&
          (summary.results === 0 ? (
            ' Nothing is stored yet.'
          ) : (
            <>
              {' '}
              {summary.results} stored results for {summary.queries} queries and
              fragments
              {summary.failed > 0 && (
                <>
                  ,{' '}
                  <strong className="stored-failed-mark">
                    {summary.failed} failed on their last run
                  </strong>
                </>
              )}
              .
            </>
          ))}
      </p>
    </section>
  );
}
