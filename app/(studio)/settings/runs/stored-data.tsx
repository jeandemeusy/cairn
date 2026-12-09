'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

import { api, ApiError } from '../../api';
import { ago, took } from '../../time';

type Stored = {
  id: string;
  slug: string;
  title: string;
  kind: 'query' | 'fragment';
  network: string;
  status: 'ready' | 'pending' | 'failed';
  rowCount: number | null;
  builtAt: string | null;
  refresh: 'full' | 'incremental' | null;
  lastError: string | null;
};

const COUNT = new Intl.NumberFormat('en');

/**
 * Every stored fragment and scheduled result with when it was built, how many
 * rows it holds and how it was last refreshed, and a rebuild from the data
 * source in full: for when the source changed under rows an incremental
 * refresh does not revisit.
 */
export function StoredData({ enabled }: { enabled: boolean }) {
  const [stored, setStored] = useState<Stored[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [rebuilding, setRebuilding] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api<{ stored: Stored[] }>('/api/v1/runs/stored')
      .then((result) => {
        if (!live) return;
        setStored(result.stored);
        setError('');
      })
      .catch((failure: ApiError) => live && setError(failure.message));
    return () => {
      live = false;
    };
  }, [enabled, revision]);

  const rebuild = async (entry: Stored) => {
    setRebuilding(entry.id);
    setNotice('');
    setError('');
    try {
      const done = await api<{ rowCount: number; durationMs: number }>(
        '/api/v1/runs/rebuild',
        { method: 'POST', body: { id: entry.id } },
      );
      setNotice(
        `Rebuilt ${entry.slug} on ${entry.network}: ${COUNT.format(done.rowCount)} rows in ${took(done.durationMs)}.`,
      );
    } catch (failure) {
      setError(
        `${entry.slug} on ${entry.network}: ${(failure as ApiError).message}`,
      );
    } finally {
      setRebuilding(null);
      setRevision((value) => value + 1);
    }
  };

  if (!enabled) return null;
  return (
    <section className="query-health">
      <h2>Stored data</h2>
      <p className="studio-muted">
        Rows kept for scheduled fragments and queries. Rebuild reads everything
        again from the data source, ignoring what is stored; the old rows keep
        serving until the new ones are ready.
      </p>
      {error && <p className="studio-error">{error}</p>}
      {notice && <p className="studio-muted">{notice}</p>}
      {!stored && !error && <p className="studio-muted">Loading…</p>}
      {stored &&
        (stored.length === 0 ? (
          <p className="studio-muted">Nothing is stored yet.</p>
        ) : (
          <div className="studio-card runs-card">
            <table className="query-table">
              <thead>
                <tr>
                  <th scope="col">Query</th>
                  <th scope="col">Source</th>
                  <th scope="col">Last built</th>
                  <th scope="col">Rows</th>
                  <th scope="col">Last refresh</th>
                  <th scope="col">
                    <span className="sr-only">Rebuild</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {stored.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <Link href={`/queries/${entry.slug}`}>
                        <strong>{entry.title}</strong>
                      </Link>{' '}
                      <span className="quiet-cell">{entry.kind}</span>
                      {entry.lastError && (
                        <div className="studio-error" title={entry.lastError}>
                          Last run failed: {entry.lastError.slice(0, 120)}
                        </div>
                      )}
                    </td>
                    <td className="quiet-cell">{entry.network}</td>
                    <td className="nowrap" title={entry.builtAt ?? undefined}>
                      {ago(entry.builtAt)}
                    </td>
                    <td className="nowrap">
                      {entry.rowCount === null
                        ? '—'
                        : COUNT.format(entry.rowCount)}
                    </td>
                    <td className="quiet-cell">{entry.refresh ?? '—'}</td>
                    <td className="row-actions">
                      <button
                        type="button"
                        className="studio-button"
                        disabled={rebuilding !== null}
                        onClick={() => void rebuild(entry)}
                      >
                        <RefreshCw size={12} aria-hidden="true" />
                        {rebuilding === entry.id
                          ? 'Rebuilding…'
                          : 'Rebuild now'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}
