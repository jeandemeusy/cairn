'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';

import { api, ApiError } from '../../api';
import { useSession } from '../../session';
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
export function StoredData() {
  const { user } = useSession();
  const enabled = Boolean(user);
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

  return (
    <main className="studio-page studio-medium">
      <header className="page-head">
        <div>
          <Link className="back-link" href="/settings/runs">
            <ArrowLeft size={14} aria-hidden="true" /> Query health
          </Link>
          <h1>Stored data</h1>
          <p className="studio-muted">
            Rows kept for scheduled fragments and queries. Rebuild reads
            everything again from the data source, ignoring what is stored; the
            old rows keep serving until the new ones are ready.
          </p>
        </div>
      </header>
      {user === null && (
        <p className="studio-muted">
          <Link href="/login?next=/settings/runs/stored">Sign in</Link> to see
          the stored data.
        </p>
      )}
      {enabled && error && <p className="studio-error">{error}</p>}
      {enabled && notice && <p className="studio-muted">{notice}</p>}
      {enabled && !stored && !error && <p className="studio-muted">Loading…</p>}
      {enabled &&
        stored &&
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
              <fieldset className="segmented">
                <legend className="sr-only">Show</legend>
                <button
                  type="button"
                  aria-pressed={!failedOnly}
                  onClick={() => setFailedOnly(false)}
                >
                  All
                </button>
                <button
                  type="button"
                  aria-pressed={failedOnly}
                  onClick={() => setFailedOnly(true)}
                >
                  Failed{failing > 0 ? ` (${failing})` : ''}
                </button>
              </fieldset>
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
                              <span className="stored-count">
                                {entry.rowCount === null
                                  ? '—'
                                  : COUNT.format(entry.rowCount)}
                              </span>
                              {entry.lastError ? (
                                <span
                                  className="stored-failed-mark"
                                  title={entry.lastError}
                                >
                                  <AlertTriangle size={12} aria-hidden="true" />
                                  Failed {ago(entry.builtAt)}
                                </span>
                              ) : (
                                <span
                                  className="stored-age"
                                  title={
                                    entry.builtAt
                                      ? `Built ${entry.builtAt}, ${entry.refresh ?? 'not refreshed'}`
                                      : undefined
                                  }
                                >
                                  {ago(entry.builtAt)}
                                  {entry.refresh === 'incremental'
                                    ? ' · incr.'
                                    : ''}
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
    </main>
  );
}
