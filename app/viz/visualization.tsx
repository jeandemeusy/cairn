'use client';

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Copy } from 'lucide-react';

import type { Encoding, Options } from '@/lib/viz/config';

import { heatColor } from '../chart-theme';
import { usePalette } from '../style';
import {
  formatCategory,
  formatTableText,
  formatValue,
  toNumber,
} from './format';
import { sortTableRows } from './table-sort';
import './viz.css';
import { asText } from '@/lib/viz/text';
import { tableLink } from '@/lib/viz/links';
import { shareSeries } from './series';
import {
  Missing,
  index,
  type Column,
  type VisualizationProps,
} from './kinds/shared';

export { Missing };
export type { Column, VisualizationProps };

// The two kinds drawn with the chart library load on demand: a page without a
// chart never downloads it, and one with a chart gets it in its own chunk
// after the page itself.
const Cartesian = lazy(() =>
  import('./kinds/cartesian').then((module) => ({ default: module.Cartesian })),
);
const PieView = lazy(() =>
  import('./kinds/pie').then((module) => ({ default: module.PieView })),
);

/** Stands in for a chart while its code loads, as tall as the chart will be. */
function ChartLoading({ height }: { height: number }) {
  return (
    <output className="viz-missing" style={{ minHeight: height }}>
      <p>Loading chart</p>
    </output>
  );
}

/**
 * Draws a visualization's rows as its chart type.
 *
 * Rows come from the server already shaped by the visualization's steps; this
 * only maps columns to marks, as `encoding` says. Colours, rules and type all
 * come from the active palette, so a chart here looks like the dashboard's own
 * charts in either visual style.
 */

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Each label's share of the total, as horizontal bars, largest first. */
function Share({
  encoding,
  options,
  columns,
  rows,
  height,
  onSelect,
}: VisualizationProps) {
  const palette = usePalette();
  const xAt = index(columns, encoding.x);
  const yAt = index(columns, encoding.y?.[0] ?? encoding.value);
  if (xAt < 0 || yAt < 0) {
    return (
      <Missing
        message="Choose a label column (x) and a value column (y)."
        height={height}
      />
    );
  }
  // Labels are series here: they take the same colours, names and hiding.
  const styles = new Map(
    shareSeries(columns, rows, encoding, options, palette).map((entry) => [
      entry.key,
      entry,
    ]),
  );
  const entries = rows
    .map((row) => ({
      row,
      label: row[xAt],
      value: toNumber(row[yAt]) ?? 0,
      style: styles.get(asText(row[xAt] ?? 'null'))!,
    }))
    .sort((a, b) => b.value - a.value)
    .filter((entry) => entry.style && !entry.style.hidden);
  const total = entries.reduce((sum, entry) => sum + entry.value, 0);
  return (
    <ol className="viz-share" style={{ maxHeight: height }}>
      {entries.map((entry) => {
        const share = total > 0 ? entry.value / total : 0;
        const content = (
          <>
            <span
              className="viz-share-label"
              title={String(entry.label as string)}
            >
              {entry.style.label}
            </span>
            <span className="viz-share-bar">
              <i
                style={{
                  width: `${Math.max(share * 100, 0.5)}%`,
                  background: entry.style.color,
                }}
              />
            </span>
            <span className="viz-share-value">
              {formatValue(share, 'percent')}
              <small>{formatValue(entry.value, options.format)}</small>
            </span>
          </>
        );
        return (
          <li key={String(entry.label as string)}>
            {onSelect ? (
              <button
                type="button"
                onClick={() =>
                  onSelect(
                    Object.fromEntries(
                      columns.map((column, i) => [column.name, entry.row[i]]),
                    ),
                  )
                }
              >
                {content}
              </button>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ol>
  );
}

type Hover = { x: number; y: number; label: string; value: string };

/** A shaded grid: rows × columns, darker where the value is larger. */
function Grid({
  encoding,
  options,
  columns,
  rows,
  height,
  cohort,
}: VisualizationProps & { cohort: boolean }) {
  const palette = usePalette();
  const frame = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const xAt = index(columns, encoding.x);
  const rowAt = index(columns, encoding.row);
  const valueAt = index(columns, encoding.value ?? encoding.y?.[0]);
  if (xAt < 0 || rowAt < 0 || valueAt < 0) {
    return (
      <Missing
        message={`Choose ${cohort ? 'a cohort (row), an offset (x)' : 'a row and a column (x)'} and a value.`}
        height={height}
      />
    );
  }
  const sortKey = (value: unknown) =>
    toNumber(value) ?? String(value as string);
  const order = (values: unknown[]) =>
    [...new Set(values.map((value) => String(value as string)))].sort(
      (a, b) => {
        const left = sortKey(a);
        const right = sortKey(b);
        return typeof left === 'number' && typeof right === 'number'
          ? left - right
          : String(left).localeCompare(String(right));
      },
    );
  // An hour-of-week grid shows every hour and every weekday, not just the
  // ones that happened to have rows.
  const hours =
    /hour/i.test(encoding.x ?? '') &&
    rows.every((row) => /^\d{1,2}$/.test(asText(row[xAt])));
  const xs = hours
    ? Array.from({ length: 24 }, (_, hour) => String(hour))
    : order(rows.map((row) => row[xAt]));
  const weekdayRows =
    /week|dow|weekday/i.test(encoding.row ?? '') &&
    rows.every((row) => /^[1-7]$/.test(asText(row[rowAt])));
  const ys = weekdayRows
    ? ['1', '2', '3', '4', '5', '6', '7']
    : order(rows.map((row) => row[rowAt]));
  const cells = new Map<string, number>();
  for (const row of rows) {
    cells.set(
      `${String(row[rowAt] as string)}|${String(row[xAt] as string)}`,
      toNumber(row[valueAt]) ?? 0,
    );
  }
  const peak = Math.max(0, ...cells.values());
  const weekdays = weekdayRows;
  const rowLabel = (y: string) =>
    weekdays ? WEEKDAYS[Number(y) - 1] : formatCategory(y, columns[rowAt].type);
  // Cohort labels are often dates (or other long bucket names). The previous
  // fixed gutter only left room for a short label, so SVG clipped the beginning
  // of longer cohorts. Reserve space from the actual labels, with a cap so one
  // unusual value cannot squeeze the grid out of view.
  const longestRowLabel = Math.max(...ys.map((y) => rowLabel(y).length));
  const left = cohort
    ? Math.min(180, Math.max(74, longestRowLabel * 7 + 16))
    : Math.min(180, Math.max(40, longestRowLabel * 7 + 16));
  const top = 18;
  const cell = 22;
  const gap = 2;
  // Room after the last column for its centred label, which is wider than a cell.
  const width = left + xs.length * cell + 24;
  const full = top + ys.length * cell + 4;
  const labelEvery = Math.max(1, Math.ceil(xs.length / 12));

  return (
    <div
      className="chart-hover"
      ref={frame}
      onMouseLeave={() => setHover(null)}
    >
      <svg
        viewBox={`0 0 ${width} ${full}`}
        width="100%"
        height={height}
        style={{ display: 'block', margin: '0 auto', maxWidth: width * 2 }}
        preserveAspectRatio="xMidYMid meet"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an <svg> cannot be an <img>
        role="img"
        aria-label={`${encoding.value ?? 'value'} by ${encoding.row} and ${encoding.x}`}
      >
        {xs.map((x, at) =>
          at % labelEvery === 0 ? (
            <text
              key={x}
              x={left + at * cell + (cell - gap) / 2}
              y={top - 6}
              textAnchor="middle"
              fontSize="9"
              fill={palette.axis.fill}
              fontWeight={palette.axis.fontWeight}
            >
              {formatCategory(x, columns[xAt].type)}
            </text>
          ) : null,
        )}
        {ys.map((y, rowIndex) => (
          <g key={y}>
            <text
              x={left - 8}
              y={top + rowIndex * cell + (cell - gap) / 2}
              textAnchor="end"
              dominantBaseline="middle"
              fontSize="10"
              style={
                options.monoLabels
                  ? { fontFamily: 'var(--font-mono)' }
                  : undefined
              }
              fill={palette.axis.fill}
              fontWeight={palette.axis.fontWeight}
            >
              {rowLabel(y)}
            </text>
            {xs.map((x, at) => {
              const value = cells.get(`${y}|${x}`);
              if (value === undefined && cohort) return null;
              const intensity = cohort
                ? Math.min(1, value ?? 0)
                : peak > 0
                  ? (value ?? 0) / peak
                  : 0;
              return (
                <rect
                  key={x}
                  x={left + at * cell}
                  y={top + rowIndex * cell}
                  width={cell - gap}
                  height={cell - gap}
                  fill={heatColor(palette, intensity)}
                  onMouseMove={(event) => {
                    const box = frame.current?.getBoundingClientRect();
                    if (!box) return;
                    setHover({
                      x: event.clientX - box.left,
                      y: event.clientY - box.top,
                      label: `${rowLabel(y)} · ${formatCategory(x, columns[xAt].type)}`,
                      value: formatValue(
                        value ?? 0,
                        options.format ?? (cohort ? 'percent' : 'number'),
                      ),
                    });
                  }}
                />
              );
            })}
          </g>
        ))}
      </svg>
      {hover && (
        <div className="chart-tip" style={{ left: hover.x, top: hover.y }}>
          <p className="chart-tip-label">{hover.label}</p>
          <p style={{ color: palette.accent2 }}>{hover.value}</p>
        </div>
      )}
    </div>
  );
}

function Table({
  options,
  columns,
  rows,
  height,
  onSelect,
}: VisualizationProps) {
  const [page, setPage] = useState(0);
  const [overflow, setOverflow] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [capacity, setCapacity] = useState<number | null>(null);
  const [sort, setSort] = useState<{
    column: number;
    direction: 'asc' | 'desc';
  } | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const shown = options.columns?.length
    ? options.columns
        .map((name) => ({ name, at: index(columns, name) }))
        .filter((entry) => entry.at >= 0)
    : columns.map((column, at) => ({ name: column.name, at }));
  const size = Math.max(
    1,
    Math.min(
      options.pageSize ?? 100,
      capacity ?? Math.floor((height - 100) / 30),
    ),
  );
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages - 1);
  const orderedRows = useMemo(
    () =>
      sort
        ? sortTableRows(
            rows,
            sort.column,
            columns[sort.column]?.type ?? 'text',
            sort.direction,
          )
        : rows,
    [rows, columns, sort],
  );
  const numeric = (at: number) =>
    ['integer', 'bigint', 'float', 'numeric'].includes(columns[at].type);
  useEffect(() => {
    const node = tableRef.current;
    if (!node) return;
    const measure = () => {
      setOverflow(node.scrollWidth > node.clientWidth + 1);
      const rowHeight = node
        .querySelector('tbody tr')
        ?.getBoundingClientRect().height;
      if (!rowHeight) return;
      const header =
        node.querySelector('thead')?.getBoundingClientRect().height ?? 0;
      const hint =
        node.querySelector('.viz-table-tools')?.getBoundingClientRect()
          .height ?? 0;
      const pager =
        node.querySelector('.viz-table-pager')?.getBoundingClientRect()
          .height ?? 28;
      setCapacity(
        Math.max(
          1,
          Math.floor((height - header - hint - pager - 4) / rowHeight),
        ),
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.querySelector('table'))
      observer.observe(node.querySelector('table')!);
    measure();
    return () => observer.disconnect();
  }, [columns, rows, current, size, height, overflow]);
  return (
    <div
      className={`viz-table${overflow ? ' has-horizontal-overflow' : ''}`}
      ref={tableRef}
      style={{ maxHeight: height }}
    >
      <div className="viz-table-tools">
        <span>
          {overflow
            ? 'Scroll horizontally to see all columns →'
            : 'Sort loaded rows by column'}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            {shown.map((entry) => {
              const display = options.tableColumns?.[entry.name];
              const align =
                display?.align ?? (numeric(entry.at) ? 'right' : 'left');
              const size = display?.width
                ? { width: display.width, minWidth: display.width }
                : undefined;
              return (
                <th
                  key={entry.name}
                  scope="col"
                  aria-sort={
                    sort?.column === entry.at
                      ? sort.direction === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className={`align-${align}`}
                  style={size}
                >
                  <button
                    type="button"
                    className="viz-table-sort"
                    title="Sort loaded rows"
                    onClick={() => {
                      setSort((previous) =>
                        previous?.column === entry.at
                          ? previous.direction === 'asc'
                            ? { column: entry.at, direction: 'desc' }
                            : null
                          : { column: entry.at, direction: 'asc' },
                      );
                      setPage(0);
                    }}
                  >
                    {options.labels?.[entry.name] ?? entry.name}
                    {sort?.column === entry.at
                      ? sort.direction === 'asc'
                        ? ' ↑'
                        : ' ↓'
                      : ''}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {orderedRows
            .slice(current * size, (current + 1) * size)
            .map((row, at) => (
              <tr
                key={current * size + at}
                className={onSelect ? 'selectable' : undefined}
                onClick={
                  onSelect
                    ? () =>
                        onSelect(
                          Object.fromEntries(
                            columns.map((column, i) => [column.name, row[i]]),
                          ),
                        )
                    : undefined
                }
              >
                {shown.map((entry) => {
                  const value = row[entry.at];
                  const type = columns[entry.at].type;
                  const format = options.formats?.[entry.name];
                  const display = options.tableColumns?.[entry.name];
                  const raw = asText(value);
                  const link = display?.link
                    ? tableLink(
                        display.link,
                        Object.fromEntries(
                          columns.map((column, i) => [column.name, row[i]]),
                        ),
                      )
                    : null;
                  const full = display?.text
                    ? raw
                    : /^0x[0-9a-f]{16,}$/i.test(raw)
                      ? raw
                      : format || numeric(entry.at)
                        ? formatValue(value, format ?? options.format)
                        : formatCategory(value, type);
                  const text = formatTableText(full, display);
                  const align =
                    display?.align ?? (numeric(entry.at) ? 'right' : 'left');
                  const size = display?.width
                    ? { width: display.width, minWidth: display.width }
                    : undefined;
                  return (
                    <td
                      key={entry.name}
                      className={[
                        `align-${align}`,
                        type === 'bytes' || display?.monospace ? 'mono' : '',
                        display?.width ? 'fixed' : '',
                      ].join(' ')}
                      style={size}
                      title={text !== full || display?.width ? full : undefined}
                      onCopy={(event) => {
                        if (text === full) return;
                        event.clipboardData.setData('text/plain', full);
                        event.preventDefault();
                      }}
                    >
                      {link ? (
                        <a
                          className="viz-row-link"
                          href={link.href}
                          target={link.external ? '_blank' : undefined}
                          rel={
                            link.external ? 'noopener noreferrer' : undefined
                          }
                          onClick={(event) => event.stopPropagation()}
                        >
                          {text}
                        </a>
                      ) : onSelect &&
                        entry ===
                          (shown.find((column) =>
                            /^0x[0-9a-f]{40,}$/i.test(asText(row[column.at])),
                          ) ?? shown[0]) ? (
                        <button
                          type="button"
                          className="viz-row-link"
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelect(
                              Object.fromEntries(
                                columns.map((column, i) => [
                                  column.name,
                                  row[i],
                                ]),
                              ),
                            );
                          }}
                          aria-label={`Open record for ${full}`}
                        >
                          {text}
                        </button>
                      ) : (
                        text
                      )}
                      {/^0x[0-9a-f]{40,}$/i.test(raw) && (
                        <button
                          type="button"
                          className="viz-copy"
                          aria-label={
                            copyError === raw
                              ? 'Copy failed'
                              : copied === raw
                                ? 'Copied address'
                                : `Copy ${entry.name}`
                          }
                          title={
                            copyError === raw
                              ? 'Copy failed; select the value to copy it'
                              : copied === raw
                                ? 'Copied'
                                : 'Copy full value'
                          }
                          onClick={(event) => {
                            event.stopPropagation();
                            void (async () => {
                              try {
                                await navigator.clipboard.writeText(raw);
                                setCopyError(null);
                                setCopied(raw);
                              } catch {
                                setCopied(null);
                                setCopyError(raw);
                              }
                            })();
                          }}
                        >
                          <Copy size={12} aria-hidden="true" />
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
        </tbody>
      </table>
      {pages > 1 && (
        <div className="viz-table-pager">
          <button
            type="button"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            Previous
          </button>
          <span>
            {current + 1} / {pages}
          </span>
          <button
            type="button"
            disabled={current >= pages - 1}
            onClick={() => setPage(current + 1)}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

/** The figure of a number tile: the first row of y[0], formatted. */
const TILE_DAY = new Intl.DateTimeFormat('en', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const TILE_TIME = new Intl.DateTimeFormat('en', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});

export function numberFigure(
  encoding: Encoding,
  options: Options,
  columns: Column[],
  rows: unknown[][],
): { figure: string; note: string } {
  const at = index(columns, encoding.y?.[0] ?? columns[0]?.name);
  const noteAt = index(columns, encoding.note);
  const row = rows[0];
  const temporal = (column: Column | undefined) =>
    column !== undefined &&
    ['date', 'timestamp', 'timestamptz'].includes(column.type);
  // A moment reads as its day, large, with the time of day in the note: a
  // whole timestamp does not fit a tile's figure.
  const moment =
    row && at >= 0 && row[at] !== null && temporal(columns[at])
      ? new Date(asText(row[at]))
      : null;
  const figure = moment
    ? Number.isNaN(moment.getTime())
      ? asText(row?.[at])
      : TILE_DAY.format(moment)
    : row && at >= 0
      ? formatValue(row[at], options.format)
      : '—';
  const noteFormat = encoding.note
    ? options.formats?.[encoding.note]
    : undefined;
  const note = [
    moment && columns[at].type !== 'date' && !Number.isNaN(moment.getTime())
      ? `${TILE_TIME.format(moment)} UTC`
      : '',
    noteAt >= 0 && row
      ? noteFormat
        ? formatValue(row[noteAt], noteFormat)
        : formatCategory(row[noteAt], columns[noteAt].type)
      : '',
    options.caption ?? '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { figure, note };
}

export function VisualizationBody(props: VisualizationProps) {
  const { type, columns, rows, height } = props;
  if (!columns.length)
    return <Missing message="No data stored yet." height={height} />;
  switch (type) {
    case 'number': {
      const { figure, note } = numberFigure(
        props.encoding,
        props.options,
        columns,
        rows,
      );
      return (
        <div
          className="viz-number"
          style={{ minHeight: Math.min(height, 140) }}
        >
          <strong>{figure}</strong>
          {note && <p>{note}</p>}
        </div>
      );
    }
    case 'line':
    case 'area':
    case 'bar':
      return (
        <Suspense fallback={<ChartLoading height={height} />}>
          <Cartesian {...props} />
        </Suspense>
      );
    case 'share':
      return <Share {...props} />;
    case 'pie':
      return (
        <Suspense fallback={<ChartLoading height={height} />}>
          <PieView {...props} />
        </Suspense>
      );
    case 'heatmap':
      return <Grid {...props} cohort={false} />;
    case 'cohort':
      return <Grid {...props} cohort />;
    case 'table':
      return <Table {...props} />;
    default:
      return (
        <Missing
          message={`Unknown chart type ${String(type)}`}
          height={height}
        />
      );
  }
}
