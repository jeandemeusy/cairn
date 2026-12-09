'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

import { api, ApiError } from '../../api';
import { ago, took } from '../../time';
import {
  filterGroups,
  groupStored,
  newest,
  sourceColumns,
  type StoredEntry as Stored,
} from './stored-matrix';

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
  const [configured, setConfigured] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    Promise.all([
      api<{ stored: Stored[] }>('/api/v1/runs/stored'),
      api<{ networks: Array<{ id: string }> }>('/api/v1/networks').catch(
        () => ({ networks: [] }),
      ),
    ])
      .then(([result, sources]) => {
        if (!live) return;
        setStored(result.stored);
        setConfigured(sources.networks.map((source) => source.id));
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

  const columns = useMemo(
    () => sourceColumns(stored ?? [], configured),
    [stored, configured],
  );
  const groups = useMemo(() => groupStored(stored ?? []), [stored]);
  const shown = useMemo(
    () => filterGroups(groups, { text, failedOnly }),
    [groups, text, failedOnly],
  );
  const failing = groups.filter((group) => group.failed > 0).length;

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
          <>
            <div className="stored-filter">
              <input
                type="search"
                className="studio-input"
                placeholder="Filter by name"
                aria-label="Filter stored data by name"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <label className="stored-failed">
                <input
                  type="checkbox"
                  checked={failedOnly}
                  onChange={(event) => setFailedOnly(event.target.checked)}
                />
                Failed only{failing > 0 ? ` (${failing})` : ''}
              </label>
              <span className="studio-muted">
                {shown.length} of {groups.length}
              </span>
            </div>
            <div className="studio-card runs-card">
              <table className="query-table stored-grid">
                <thead>
                  <tr>
                    <th scope="col">Query</th>
                    {columns.map((column) => (
                      <th
                        key={column.id}
                        scope="col"
                        className={column.configured ? undefined : 'quiet-cell'}
                        title={
                          column.configured
                            ? undefined
                            : 'Not a configured data source any more'
                        }
                      >
                        {column.id}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((group) => (
                    <tr key={group.slug}>
                      <td>
                        <Link href={`/queries/${group.slug}`}>
                          <strong>{group.title}</strong>
                        </Link>{' '}
                        <span className="quiet-cell">{group.kind}</span>
                      </td>
                      {columns.map((column) => {
                        const cell = group.cells.get(column.id);
                        if (!cell) {
                          return (
                            <td key={column.id} className="quiet-cell">
                              —
                            </td>
                          );
                        }
                        const entry = newest(cell);
                        return (
                          <td key={column.id} className="stored-cell">
                            <div className="stored-cell-inner">
                              <span
                                className="stored-figures"
                                title={
                                  entry.builtAt
                                    ? `Built ${entry.builtAt}, ${entry.refresh ?? 'not refreshed'}`
                                    : undefined
                                }
                              >
                                {entry.rowCount === null
                                  ? '—'
                                  : COUNT.format(entry.rowCount)}
                                <span className="quiet-cell">
                                  {' '}
                                  {ago(entry.builtAt)}
                                  {entry.refresh === 'incremental'
                                    ? ' · incr.'
                                    : ''}
                                </span>
                              </span>
                              {entry.lastError && (
                                <span
                                  className="stored-failed-mark"
                                  title={entry.lastError}
                                >
                                  <AlertTriangle size={12} aria-hidden="true" />
                                  Failed
                                </span>
                              )}
                              <button
                                type="button"
                                className="studio-button stored-rebuild"
                                disabled={rebuilding !== null}
                                aria-label={`Rebuild ${group.title} on ${column.id}`}
                                title="Rebuild now: read everything again from the data source"
                                onClick={() => void rebuild(entry)}
                              >
                                <RefreshCw size={12} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ))}
    </section>
  );
}
