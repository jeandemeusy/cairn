'use client';

import Link from 'next/link';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { nextRefresh } from '@/lib/viz/provenance-format';
import type { ChartProvenance } from '@/lib/viz/provenance';
import { api, ApiError } from '../api';
import { ago } from '../time';

/**
 * Where a dashboard's numbers come from, read-only: for each chart, the query
 * it reads, its data sources, when it was last refreshed and when it next is.
 * Open to anyone who can see the dashboard, and shows each of them only what
 * they may read.
 */
export function DataDialog({
  slug,
  onClose,
}: {
  slug: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [charts, setCharts] = useState<ChartProvenance[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
    api<{ charts: ChartProvenance[] }>(`/api/v1/dashboards/${slug}/provenance`)
      .then((loaded) => setCharts(loaded.charts))
      .catch((failure: unknown) =>
        setError(
          failure instanceof ApiError
            ? failure.message
            : 'Could not load where the data comes from.',
        ),
      );
  }, [slug]);

  return (
    <dialog
      ref={dialog}
      className="modal data-dialog"
      aria-label="Where this dashboard's data comes from"
      onClose={onClose}
    >
      <div className="modal-head">
        <h2>Data</h2>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="modal-body data-body">
        <p className="data-lead">
          The query behind each chart, and when its data was last refreshed.
        </p>
        {error && (
          <p className="studio-error" role="alert">
            {error}
          </p>
        )}
        {!error && charts === null && <p className="data-empty">Loading…</p>}
        {charts?.length === 0 && <p className="data-empty">This dashboard has no charts.</p>}
        {charts && charts.length > 0 && (
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Chart</th>
                <th scope="col">Query</th>
                <th scope="col">Data source</th>
                <th scope="col">Last refresh</th>
                <th scope="col">Next refresh</th>
              </tr>
            </thead>
            <tbody>
              {charts.map((chart) =>
                chart.state === 'private' ? (
                  <tr key={chart.id}>
                    <th scope="row">{chart.title}</th>
                    <td colSpan={4} className="data-muted">
                      Private
                    </td>
                  </tr>
                ) : (
                  <tr key={chart.id}>
                    <th scope="row">{chart.title}</th>
                    <td>
                      {chart.query.href ? (
                        <Link href={chart.query.href}>{chart.query.title || chart.query.slug}</Link>
                      ) : (
                        chart.query.title || chart.query.slug
                      )}
                    </td>
                    <td>{chart.sources.map((source) => source.label).join(', ') || '—'}</td>
                    <td title={chart.lastRefresh ?? undefined}>
                      {chart.lastRefresh ? ago(chart.lastRefresh) : 'Never'}
                    </td>
                    <td className="data-muted">
                      {nextRefresh(chart.lastRefresh, chart.refreshSeconds)}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </div>
    </dialog>
  );
}
