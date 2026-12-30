'use client';

import {
  type CSSProperties,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Copy } from 'lucide-react';

import { tableLink } from '@/lib/viz/links';
import { asText } from '@/lib/viz/text';

import { formatCell, formatTableText, isTimeType, timeParts } from '../format';
import { usePalette } from '../../style';
import { Pager, PagerSlot } from '../pager';
import { SplitBar } from '../split-bar';
import {
  barFraction,
  barScale,
  defaultFormat,
  isNumericType,
  partColumns,
  partSize,
  signOf,
  splitScale,
  splitTotal,
} from '../table-cells';
import { sortTableRows } from '../table-sort';
import { index, type VisualizationProps } from './shared';

/**
 * A date whose parts line up from row to row: letters and one-digit days are
 * narrower than others, so the month and each short number get a fixed width.
 */
function AlignedTime({ text }: { text: string }) {
  return timeParts(text).map((part, at) =>
    at % 2 ? (
      <span key={at} className={/\d/.test(part) ? 'viz-digits' : 'viz-month'}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function Table({
  options,
  columns,
  rows,
  allRows,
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
  // The pager then takes no height from the rows.
  const inFooter = useContext(PagerSlot) !== null;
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
  const numeric = (at: number) => isNumericType(columns[at].type);
  const barred = shown.filter((entry) => {
    const display = options.tableColumns?.[entry.name];
    return display?.bar && !display.text && numeric(entry.at);
  });
  // The columns drawn in segments; the others keep the plain bar.
  const splits = new Map(
    barred.flatMap((entry) => {
      const parts = partColumns(
        columns,
        entry.name,
        options.tableColumns?.[entry.name]?.parts,
      );
      return parts.length ? [[entry.at, parts] as const] : [];
    }),
  );
  // Over every loaded row, so that paging, sorting and searching keep the scale.
  const scales = new Map(
    barred.map((entry) => {
      const parts = splits.get(entry.at);
      return [
        entry.at,
        parts
          ? splitScale(allRows ?? rows, parts)
          : barScale(allRows ?? rows, entry.at),
      ];
    }),
  );
  // One colour per part column, the same in every bar that has it.
  const segments = [...new Set([...splits.values()].flat())];
  const { categorical } = usePalette();
  const colorOf = (at: number) =>
    categorical[segments.indexOf(at) % categorical.length];
  const header = (name: string) => options.labels?.[name] ?? name;
  const fullText = (value: unknown, at: number) => {
    const { name, type } = columns[at];
    const raw = asText(value);
    return options.tableColumns?.[name]?.text ||
      /^0x[0-9a-f]{16,}$/i.test(raw)
      ? raw
      : formatCell(
          value,
          type,
          options.formats?.[name] ??
            (numeric(at) ? defaultFormat(options) : undefined),
        );
  };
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
      const legend =
        node.querySelector('.viz-table-legend')?.getBoundingClientRect()
          .height ?? 0;
      const hint =
        node.querySelector('.viz-table-tools')?.getBoundingClientRect()
          .height ?? 0;
      const pager =
        node.querySelector('.viz-table-pager')?.getBoundingClientRect()
          .height ?? (inFooter ? 0 : 28);
      setCapacity(
        Math.max(
          1,
          Math.floor(
            (height - header - legend - hint - pager - 4) / rowHeight,
          ),
        ),
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.querySelector('table'))
      observer.observe(node.querySelector('table')!);
    measure();
    return () => observer.disconnect();
  }, [columns, rows, current, size, height, overflow, inFooter, segments.length]);
  return (
    <div
      className={`viz-table${overflow ? ' has-horizontal-overflow' : ''}`}
      ref={tableRef}
      style={{ maxHeight: height }}
    >
      {overflow && (
        <div className="viz-table-tools">
          <span>Scroll horizontally to see all columns →</span>
        </div>
      )}
      {segments.length > 0 && (
        <ul className="viz-table-legend" aria-label="Bar segments">
          {segments.map((at) => (
            <li key={at}>
              <i style={{ background: colorOf(at) }} aria-hidden="true" />
              {header(columns[at].name)}
            </li>
          ))}
        </ul>
      )}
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
                    {header(entry.name)}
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
                  const full = fullText(value, entry.at);
                  const text = formatTableText(full, display);
                  const time = isTimeType(type) && !display?.text;
                  const shownText = time ? <AlignedTime text={text} /> : text;
                  const align =
                    display?.align ?? (numeric(entry.at) ? 'right' : 'left');
                  const size = display?.width
                    ? { width: display.width, minWidth: display.width }
                    : undefined;
                  const sign =
                    display?.signColor && !display.text && numeric(entry.at)
                      ? signOf(value)
                      : null;
                  const scale = scales.get(entry.at);
                  const parts = splits.get(entry.at);
                  const fraction =
                    scale === undefined || parts
                      ? 0
                      : barFraction(value, scale);
                  const total = parts ? splitTotal(row, parts) : 0;
                  return (
                    <td
                      key={entry.name}
                      className={
                        [
                          `align-${align}`,
                          type === 'bytes' || display?.monospace ? 'mono' : '',
                          display?.width ? 'fixed' : '',
                          time ? 'time' : '',
                        ].join(' ') +
                        (sign ? (sign > 0 ? ' positive' : ' negative') : '') +
                        (scale === undefined ? '' : ' bar-column')
                      }
                      style={size}
                      title={text !== full || display?.width ? full : undefined}
                      onCopy={(event) => {
                        if (text === full) return;
                        event.clipboardData.setData('text/plain', full);
                        event.preventDefault();
                      }}
                    >
                      {fraction > 0 && (
                        <span
                          className={`viz-cell-bar${signOf(value) === -1 ? ' negative' : ''}`}
                          style={{ '--bar': fraction } as CSSProperties}
                          aria-hidden="true"
                        />
                      )}
                      {parts && (
                        <SplitBar
                          column={header(entry.name)}
                          fraction={total && total / scale!}
                          parts={parts.map((at) => ({
                            name: header(columns[at].name),
                            value: fullText(row[at], at),
                            share: total && partSize(row[at]) / total,
                            color: colorOf(at),
                          }))}
                        />
                      )}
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
                          {shownText}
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
                          {shownText}
                        </button>
                      ) : (
                        shownText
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
      <Pager page={current} pages={pages} onPage={setPage} />
    </div>
  );
}
