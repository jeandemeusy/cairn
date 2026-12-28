'use client';

import { memo, useId, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarStack,
  Brush,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import type { Format, Options, SeriesMark } from '@/lib/viz/config';

import { usePalette } from '../../style';
import { formatCategory, formatValue, toNumber } from '../format';
import {
  alignedTicks,
  axisExtent,
  axisMax,
  hourTicks,
  niceTicks,
  linearBarAxis,
} from '../axis';
import { pivot, type DrawnSeries } from '../series';
import {
  domainOf,
  tickFormatFor,
  tipValue,
  toLinear,
  tooltipRows,
  xFormatFor,
  type TipEntry,
} from '../chart-format';
import { cartesianTable, chartLabel, visibleSeries } from '../chart-table';
import { ChartFrame } from './chart-frame';
import { Missing, index, type VisualizationProps } from './shared';

function ChartTooltip({
  active,
  payload,
  label,
  series,
  xType,
  xFormat,
  formatOf,
  total,
  percent,
}: {
  active?: boolean;
  payload?: TipEntry[];
  label?: unknown;
  series: DrawnSeries[];
  xType?: string;
  xFormat?: Format;
  formatOf: (entry: DrawnSeries) => Options['format'];
  total: boolean;
  percent: boolean;
}) {
  const palette = usePalette();
  if (!active || !payload?.length) return null;
  const { rows, shown, rest, sum } = tooltipRows(payload, series);
  const format = (entry: DrawnSeries | undefined, value: number) =>
    tipValue(value, entry, formatOf, percent);
  return (
    <div className="viz-tip" style={palette.tooltip}>
      <p className="viz-tip-label">{formatCategory(label, xType, xFormat)}</p>
      <ul>
        {shown.map(({ entry, value }) => (
          <li key={entry.dataKey}>
            <i style={{ background: entry.color }} />
            <span>{entry.label}</span>
            <b>{format(entry, value)}</b>
          </li>
        ))}
        {rest.length > 0 && (
          <li className="viz-tip-more">
            <i />
            <span>and {rest.length} more</span>
            <b>
              {format(
                rest[0].entry,
                rest.reduce((acc, row) => acc + row.value, 0),
              )}
            </b>
          </li>
        )}
        {total && rows.length > 1 && (
          <li className="viz-tip-total">
            <i />
            <span>Total</span>
            <b>{format(rows[0].entry, sum)}</b>
          </li>
        )}
      </ul>
    </div>
  );
}

/** The dash of a line set to `dashed`. */
const DASH = '6 4';

/** A legend entry's key: its colour, drawn as a dashed line for a dashed one. */
function LegendSwatch({ entry }: { entry: DrawnSeries }) {
  if (!entry.dashed) return <i style={{ background: entry.color }} />;
  return (
    <svg
      className="viz-dash"
      width="20"
      height="10"
      viewBox="0 0 20 10"
      aria-hidden="true"
    >
      <line
        x1="0"
        y1="5"
        x2="20"
        y2="5"
        stroke={entry.color}
        strokeWidth="2"
        strokeDasharray={DASH}
      />
    </svg>
  );
}

/** The legend: every series, click one to hide or show it, or all at once. */
function Legend({
  series,
  off,
  onToggle,
  onAll,
  onOnly,
}: {
  series: DrawnSeries[];
  off: Set<string>;
  onToggle: (key: string) => void;
  onAll: () => void;
  onOnly: (key: string) => void;
}) {
  const allOn = series.every((entry) => !off.has(entry.key));
  return (
    <ul className="viz-legend" aria-label="Series; scroll for more">
      {series.length > 5 && (
        <li className="viz-legend-info">
          {series.length} series · scroll for more
        </li>
      )}
      {series.length > 1 && (
        <li className="viz-legend-show-all">
          <button type="button" aria-pressed={allOn} onClick={onAll}>
            <i className="all" />
            <span>Show all</span>
          </button>
        </li>
      )}
      {series.map((entry) => (
        <li key={entry.key}>
          <button
            type="button"
            aria-pressed={!off.has(entry.key)}
            title={entry.label}
            onClick={() => onToggle(entry.key)}
          >
            <LegendSwatch entry={entry} />
            <span>{entry.label}</span>
          </button>
          <button
            type="button"
            className="viz-legend-only"
            aria-label={`Show only ${entry.label}`}
            onClick={() => onOnly(entry.key)}
          >
            Only
          </button>
        </li>
      ))}
    </ul>
  );
}

function axisLabel(
  title: string | undefined,
  side: 'left' | 'right' | 'bottom',
  palette: ReturnType<typeof usePalette>,
) {
  if (!title) return undefined;
  return side === 'bottom'
    ? {
        value: title,
        position: 'insideBottom' as const,
        offset: -2,
        fill: palette.axis.fill,
        fontSize: 11,
      }
    : {
        value: title,
        angle: side === 'left' ? -90 : 90,
        position:
          side === 'left' ? ('insideLeft' as const) : ('insideRight' as const),
        style: { textAnchor: 'middle' as const },
        fill: palette.axis.fill,
        fontSize: 11,
      };
}

export const Cartesian = memo(function Cartesian({
  type,
  encoding,
  options,
  columns,
  rows,
  height,
  title,
  rangeEnd,
  hoursFrom,
  hoursTo,
  onSelect,
}: VisualizationProps) {
  const palette = usePalette();
  const idPrefix = useId().replace(/:/g, '');
  const fallback = (
    type === 'line' || type === 'area' ? type : 'bar'
  ) as SeriesMark;
  const shaped = useMemo(
    () => pivot(columns, rows, encoding, options, palette, fallback, rangeEnd),
    [columns, rows, encoding, options, palette, fallback, rangeEnd],
  );
  // Series switched off from the legend: this view only, never saved.
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const pivoted = typeof shaped === 'string' ? null : shaped;
  const series = useMemo(() => pivoted?.series ?? [], [pivoted]);
  const drawn = useMemo(() => visibleSeries(series, off), [series, off]);
  const percent = Boolean(options.normalize);
  const log = (side: 'left' | 'right') =>
    !percent &&
    Boolean((side === 'left' ? options.yAxis : options.rightAxis)?.log);
  const linear = Boolean(options.xAxis?.linear);
  const timeType = ['date', 'timestamptz', 'timestamp'].includes(
    pivoted?.xType ?? '',
  );
  const points = useMemo(
    () =>
      linear ? toLinear(pivoted?.data ?? NO_POINTS, timeType) : pivoted?.data,
    [linear, pivoted, timeType],
  );
  const logLeft = log('left');
  const logRight = log('right');
  const data = useMemoData(
    points ?? NO_POINTS,
    drawn,
    percent,
    logLeft,
    logRight,
  );
  const stacked = Boolean(options.stacked) || percent;
  // Bars side by side at one x: a stack per axis, or one per series.
  const barStacks = useMemo(() => {
    const byAxis = new Map<string, DrawnSeries[]>();
    for (const entry of drawn) {
      if (entry.mark !== 'bar') continue;
      byAxis.set(entry.axis, [...(byAxis.get(entry.axis) ?? []), entry]);
    }
    return byAxis;
  }, [drawn]);
  const barCount = drawn.filter((entry) => entry.mark === 'bar').length;
  const xKind = pivoted?.xType;
  const hours = useMemo(
    () =>
      hoursFrom !== undefined && hoursTo !== undefined && xKind !== 'date'
        ? { from: hoursFrom, to: hoursTo }
        : undefined,
    [hoursFrom, hoursTo, xKind],
  );
  // The padded domain of a linear axis and the width of its bars.
  const barAxis = useMemo(
    () =>
      linear && barCount
        ? linearBarAxis(
            data.map((point) => Number(point.x)),
            timeType,
            xKind === 'date',
            stacked ? barStacks.size : barCount,
            hours,
          )
        : null,
    [linear, barCount, data, timeType, xKind, stacked, barStacks, hours],
  );
  const rightUsed = drawn.some((entry) => entry.axis === 'right');
  // Round ticks per axis, or null to let the chart library pick: aligned
  // across both axes when asked, else for each automatic axis that starts at
  // zero. Scans the data, so it only reruns when its inputs change.
  const ticks = useMemo(() => {
    const isLog = (side: 'left' | 'right') =>
      side === 'left' ? logLeft : logRight;
    // An axis whose range is left to the chart: not a percent, log or fixed one.
    const automatic = (side: 'left' | 'right') => {
      const axis = side === 'left' ? options.yAxis : options.rightAxis;
      return !(
        (percent && side === 'left') ||
        isLog(side) ||
        axis?.min !== undefined ||
        axis?.max !== undefined ||
        axis?.zero === false
      );
    };
    const keysOf = (side: 'left' | 'right') =>
      drawn
        .filter((entry) => entry.axis === side)
        .map((entry) => entry.dataKey);
    const stackedOn = (side: 'left' | 'right') =>
      stacked &&
      drawn.some((entry) => entry.axis === side && entry.mark !== 'line');
    const volume = (side: 'left' | 'right') =>
      tickFormatFor(options, side, percent) === 'gigabytes';
    // Both axes share the zero line when asked and both ranges are automatic.
    const aligned =
      options.alignZero &&
      rightUsed &&
      drawn.some((entry) => entry.axis === 'left') &&
      automatic('left') &&
      automatic('right')
        ? alignedTicks(
            (['left', 'right'] as const).map((side) => ({
              ...axisExtent(data, keysOf(side), stackedOn(side)),
              volume: volume(side),
            })),
          )
        : null;
    const forSide = (side: 'left' | 'right') => {
      if (aligned) return aligned[side === 'left' ? 0 : 1];
      if (!automatic(side)) return null;
      const max = axisMax(data, keysOf(side), stackedOn(side));
      return max === null ? null : niceTicks(max, { volume: volume(side) });
    };
    return { left: forSide('left'), right: forSide('right') };
  }, [options, percent, logLeft, logRight, drawn, stacked, rightUsed, data]);
  if (typeof shaped === 'string')
    return <Missing message={shaped} height={height} />;
  const { xType } = shaped;
  const xFormat = xFormatFor(
    shaped.data,
    xType,
    options.formats?.[encoding.x ?? ''],
    hours !== undefined,
  );
  // A stacked area keeps a flat fill: a fade would show the layers through each other.
  const gradient = palette.areaGradient && !stacked;

  const xAt = index(columns, encoding.x);
  const select = onSelect
    ? (point: { payload?: Record<string, unknown> } | undefined) => {
        if (!point?.payload) return;
        const x = point.payload.x;
        const row = rows.find(
          (candidate) =>
            candidate[xAt] === x ||
            (linear &&
              (timeType
                ? Date.parse(String(candidate[xAt]))
                : Number(candidate[xAt])) === x),
        );
        if (row)
          onSelect(
            Object.fromEntries(
              columns.map((column, at) => [column.name, row[at]]),
            ),
          );
      }
    : undefined;

  const tickFormat = (side: 'left' | 'right') =>
    tickFormatFor(options, side, percent);
  const formatOf = (entry: DrawnSeries) =>
    (entry.axis === 'right' ? options.rightAxis?.format : undefined) ??
    options.format;
  const legendShown =
    options.legend ?? series.filter((entry) => !entry.hidden).length > 1;
  const margin = {
    top: 16,
    right: rightUsed ? 4 : 12,
    left: options.yAxis?.title ? 8 : 0,
    bottom: options.xAxis?.title ? 14 : 0,
  };
  const yAxis = (side: 'left' | 'right') => {
    const axis = side === 'left' ? options.yAxis : options.rightAxis;
    const sideTicks = ticks[side];
    return (
      <YAxis
        yAxisId={side}
        orientation={side}
        axisLine={false}
        tickLine={false}
        tick={palette.axis}
        width={axis?.title ? 76 : 64}
        scale={log(side) ? 'log' : 'auto'}
        domain={
          sideTicks
            ? [sideTicks[0], sideTicks[sideTicks.length - 1]]
            : domainOf(axis, percent && side === 'left')
        }
        ticks={sideTicks ?? undefined}
        allowDataOverflow={axis?.min !== undefined || axis?.max !== undefined}
        label={axisLabel(axis?.title, side, palette)}
        tickFormatter={(value: number) => formatValue(value, tickFormat(side))}
      />
    );
  };
  const valueLabel = (entry: DrawnSeries) =>
    options.dataLabels ? (
      <LabelList
        dataKey={entry.dataKey}
        position={entry.mark === 'bar' && stacked ? 'inside' : 'top'}
        fontSize={10}
        fill={palette.axis.fill}
        formatter={(value: unknown) =>
          percent
            ? formatValue(value, 'percent')
            : formatValue(value, 'compact')
        }
      />
    ) : null;

  const commonOf = (entry: DrawnSeries) => ({
    dataKey: entry.dataKey,
    name: entry.dataKey,
    yAxisId: entry.axis,
    isAnimationActive: false,
  });
  // A stacked bar's own corners stay square; its stack rounds the top layer.
  const bar = (entry: DrawnSeries, common: ReturnType<typeof commonOf>) => (
    <Bar
      key={entry.key}
      {...common}
      fill={entry.color}
      stroke={palette.barStroke}
      strokeWidth={palette.barStrokeWidth}
      radius={stacked ? 0 : palette.barRadius}
      // On a linear axis a bar is one step wide, so a missing day
      // shows as a gap instead of widening every bar.
      barSize={barAxis?.barSize}
      cursor={select ? 'pointer' : undefined}
      onClick={select ? (point) => select(point as never) : undefined}
    >
      {valueLabel(entry)}
    </Bar>
  );

  const chart = (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart
        data={data}
        margin={margin}
        // Negative values stack downward from zero, so a chart can plot one
        // flow above the axis and another below it.
        stackOffset="sign"
        onClick={select ? (state) => select(state as never) : undefined}
      >
        <CartesianGrid
          vertical={false}
          yAxisId="left"
          stroke={palette.grid}
          strokeDasharray={palette.gridDash ?? '2 5'}
        />
        <XAxis
          dataKey="x"
          type={linear ? 'number' : 'category'}
          scale={linear && timeType ? 'time' : undefined}
          domain={
            linear ? (barAxis?.domain ?? ['dataMin', 'dataMax']) : undefined
          }
          ticks={barAxis && timeType && hours ? hourTicks(hours) : undefined}
          axisLine={false}
          tickLine={false}
          tick={palette.axis}
          minTickGap={32}
          reversed={Boolean(options.xAxis?.reverse)}
          label={axisLabel(options.xAxis?.title, 'bottom', palette)}
          tickFormatter={(value: unknown) => formatCategory(value, xType, xFormat)}
        />
        {yAxis('left')}
        {rightUsed && yAxis('right')}
        <Tooltip
          cursor={palette.cursor}
          content={
            <ChartTooltip
              series={drawn}
              xType={xType}
              xFormat={xFormat}
              formatOf={formatOf}
              total={Boolean(options.tooltipTotal)}
              percent={percent}
            />
          }
        />
        {gradient && (
          <defs>
            {drawn.map((entry, index) =>
              entry.mark === 'area' ? (
                <linearGradient
                  key={entry.key}
                  id={`${idPrefix}-${index}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor={entry.color} stopOpacity={0.4} />
                  <stop
                    offset="100%"
                    stopColor={entry.color}
                    stopOpacity={0.02}
                  />
                </linearGradient>
              ) : null,
            )}
          </defs>
        )}
        {drawn.map((entry, index) => {
          if (entry.mark === 'bar') {
            if (!stacked) return bar(entry, commonOf(entry));
            // A stack per axis, drawn where its first bar is: it rounds only
            // the top corners of whichever layer ends up on top at each x.
            // The stack's id names its clip paths, which are looked up in the
            // whole page: two charts sharing one would clip each other's bars.
            const layers = barStacks.get(entry.axis) ?? [];
            return layers[0] === entry ? (
              <BarStack
                key={`stack-${entry.axis}`}
                stackId={`${idPrefix}-bar-${entry.axis}`}
                radius={palette.barRadius}
              >
                {layers.map((layer) => bar(layer, commonOf(layer)))}
              </BarStack>
            ) : null;
          }
          const common = commonOf(entry);
          if (entry.mark === 'area')
            return (
              <Area
                key={entry.key}
                {...common}
                stackId={stacked ? `area-${entry.axis}` : undefined}
                type={options.step ? 'stepAfter' : 'monotone'}
                stroke={palette.barStroke ?? entry.color}
                fill={gradient ? `url(#${idPrefix}-${index})` : entry.color}
                fillOpacity={gradient ? 1 : palette.areaOpacity}
                strokeWidth={
                  palette.barStroke ? palette.barStrokeWidth : palette.lineWidth
                }
                dot={false}
                activeDot={{ r: 4, strokeWidth: 0 }}
              >
                {valueLabel(entry)}
              </Area>
            );
          return (
            <Line
              key={entry.key}
              {...common}
              type={options.step ? 'stepAfter' : 'monotone'}
              stroke={entry.color}
              strokeWidth={palette.lineWidth}
              strokeDasharray={entry.dashed ? DASH : undefined}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
              connectNulls
            >
              {valueLabel(entry)}
            </Line>
          );
        })}
        {options.xAxis?.brush && data.length > 2 && (
          <Brush
            dataKey="x"
            height={22}
            travellerWidth={8}
            stroke={palette.muted}
            fill={palette.surface}
            tickFormatter={(value: unknown) => formatCategory(value, xType, xFormat)}
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );

  const shownLabels = drawn.map((entry) => entry.label);
  const described = (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a drawn chart is SVG, which an <img> cannot hold
      role="img"
      aria-label={chartLabel(type, shownLabels, title)}
    >
      {chart}
    </div>
  );
  const shownSeries = series.filter((entry) => !entry.hidden);
  const body = !legendShown ? (
    described
  ) : (
    <div
      className={`viz-cartesian legend-${options.legendPosition ?? 'auto'}`}
      style={{ '--viz-height': `${height}px` } as React.CSSProperties}
    >
      <div className="viz-cartesian-body">
        <div className="viz-plot">{described}</div>
        <Legend
          series={shownSeries}
          off={off}
          onToggle={(key) => {
            const next = new Set(off);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            setOff(next);
          }}
          onAll={() => setOff(new Set())}
          onOnly={(key) =>
            setOff(
              new Set(
                shownSeries
                  .filter((entry) => entry.key !== key)
                  .map((entry) => entry.key),
              ),
            )
          }
        />
      </div>
    </div>
  );
  return (
    <ChartFrame
      title={title}
      kind={chartLabel(type, [])}
      height={height}
      table={() =>
        cartesianTable({
          data,
          series: drawn,
          xType,
          xFormat,
          corner: options.xAxis?.title || encoding.x || 'x',
          formatOf,
          percent,
        })
      }
    >
      {body}
    </ChartFrame>
  );
});

const NO_POINTS: Array<Record<string, unknown>> = [];

/**
 * The points as drawn: shares of each point's total when normalized, and no
 * zeros or negatives on a log scale (which has no place for them).
 */
function useMemoData(
  data: Array<Record<string, unknown>>,
  drawn: DrawnSeries[],
  percent: boolean,
  logLeft: boolean,
  logRight: boolean,
) {
  return useMemo(() => {
    if (!percent && !logLeft && !logRight) return data;
    return data.map((point) => {
      const out: Record<string, unknown> = { ...point };
      if (percent) {
        const left = drawn.filter((entry) => entry.axis === 'left');
        const sum = left.reduce(
          (acc, entry) => acc + Math.abs(toNumber(point[entry.dataKey]) ?? 0),
          0,
        );
        for (const entry of left) {
          const value = toNumber(point[entry.dataKey]);
          out[entry.dataKey] = value === null || sum === 0 ? null : value / sum;
        }
      }
      for (const entry of drawn) {
        const log = entry.axis === 'left' ? logLeft : logRight;
        if (!log) continue;
        const value = toNumber(out[entry.dataKey]);
        if (value !== null && value <= 0) out[entry.dataKey] = null;
      }
      return out;
    });
  }, [data, drawn, percent, logLeft, logRight]);
}
