'use client';

import { useState } from 'react';
import { Table } from 'lucide-react';

import type { ChartTable } from '../chart-table';

/**
 * What a chart sits in: a button that swaps it for the same data as a table,
 * for readers who cannot see the chart, and the table. The chart itself is
 * described by whoever draws it.
 */
export function ChartFrame({
  title,
  kind,
  height,
  table,
  children,
}: {
  title: string | undefined;
  /** Names what the table lists when there is no title, e.g. "Line chart". */
  kind: string;
  height: number;
  /** Builds the table; only called while it is shown. */
  table: () => ChartTable;
  children: React.ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  const label = asTable ? 'Show the chart' : 'Show the data as a table';
  return (
    <div className="viz-chart-frame">
      <button
        type="button"
        className="viz-view-toggle"
        aria-pressed={asTable}
        aria-label={label}
        title={label}
        onClick={() => setAsTable(!asTable)}
      >
        <Table size={14} aria-hidden="true" />
      </button>
      {asTable ? (
        <ChartTableView
          table={table()}
          caption={title ?? `${kind} data`}
          height={height}
        />
      ) : (
        children
      )}
    </div>
  );
}

function ChartTableView({
  table,
  caption,
  height,
}: {
  table: ChartTable;
  caption: string;
  height: number;
}) {
  return (
    <div
      className="viz-table viz-chart-table"
      style={{ maxHeight: height, minHeight: Math.min(height, 160) }}
    >
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{table.corner}</th>
            {table.columns.map((column, at) => (
              <th key={at} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, at) => (
            <tr key={at}>
              <th scope="row">{row.head}</th>
              {row.cells.map((cell, cellAt) => (
                <td key={cellAt}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.note && <p className="viz-table-note">{table.note}</p>}
    </div>
  );
}
