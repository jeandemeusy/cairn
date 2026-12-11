'use client';

import { useRef, useState } from 'react';

import { asText } from '@/lib/viz/text';

import { heatColor } from '../../chart-theme';
import { usePalette } from '../../style';
import { formatCategory, formatValue, toNumber } from '../format';
import { Missing, index, type VisualizationProps } from './shared';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

type Hover = { x: number; y: number; label: string; value: string };

/** A shaded grid: rows × columns, darker where the value is larger. */
export function Grid({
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
