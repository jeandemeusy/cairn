'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { asText } from '@/lib/viz/text';

import { usePalette } from '../../style';
import { cappedNote, chartLabel, TABLE_ROWS } from '../chart-table';
import { formatValue, toNumber } from '../format';
import {
  layoutSankey,
  mergeFlows,
  NODE_WIDTH,
  shortName,
  type Flow,
  type SankeyLink,
  type SankeyNode,
} from '../sankey';
import { ChartFrame } from './chart-frame';
import { Missing, index, type VisualizationProps } from './shared';

/** Room above for the button that shows the table, and a little under. */
const TOP = 26;
const BOTTOM = 6;
const FONT = 12;
/** About how wide a character of the labels is, on the wide side. */
const CHARACTER = 7.4;

type Hovered = { x: number; y: number } & (
  | { node: SankeyNode; link?: undefined }
  | { link: SankeyLink; node?: undefined }
);

/** How much goes from each name to each other name, as bands between blocks. */
export function Sankey({
  encoding,
  options,
  columns,
  rows,
  height,
  title,
  onSelect,
}: VisualizationProps) {
  const palette = usePalette();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hovered, setHovered] = useState<Hovered | null>(null);
  const fromAt = index(columns, encoding.x);
  const toAt = index(columns, encoding.row);
  const valueAt = index(columns, encoding.value);
  const chosen = fromAt >= 0 && toAt >= 0 && valueAt >= 0;

  const flows = useMemo<Flow[]>(
    () =>
      chosen
        ? mergeFlows(
            rows.map((row) => ({
              from: asText(row[fromAt] ?? 'none'),
              to: asText(row[toAt] ?? 'none'),
              value: toNumber(row[valueAt]) ?? 0,
              row,
            })),
          )
        : [],
    [chosen, rows, fromAt, toAt, valueAt],
  );

  // The drawing is as wide as its tile: text keeps its size, nothing scrolls.
  const drawn = flows.length > 0;
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.floor(entry.contentRect.width)),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawn]);

  // Names stand outside the outer columns, with their amount when it fits.
  const { layout, side, letters, roomy } = useMemo(() => {
    const room = height - TOP - BOTTOM;
    // Which names are drawn does not depend on the width, only where they are.
    const { nodes } = layoutSankey(flows, { width: 100, height: room });
    const most = (texts: string[]) =>
      Math.max(0, ...texts.map((text) => text.length));
    const name = most(nodes.map((node) => shortName(node.label, 32)));
    const figure =
      1 + most(nodes.map((node) => formatValue(node.value, options.format)));
    const fits = (name + figure) * CHARACTER + 8 <= width * 0.25;
    const beside = Math.min(
      width * 0.28,
      (name + (fits ? figure : 0)) * CHARACTER + 8,
    );
    return {
      layout: layoutSankey(flows, { width: width - beside * 2, height: room }),
      side: beside,
      letters: Math.floor((beside - 8) / CHARACTER) - (fits ? figure : 0),
      roomy: fits,
    };
  }, [flows, width, height, options.format]);

  // A name has one colour wherever it stands. Past the distinct ones, and for
  // names that only receive, blocks are neutral.
  const colors = useMemo(() => {
    const sent = new Map<string, number>();
    for (const { source, value } of layout.links)
      if (!source.folded)
        sent.set(source.label, (sent.get(source.label) ?? 0) + value);
    return new Map(
      [...sent.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, palette.categorical.length)
        .map(([name], at) => [name, palette.categorical[at]]),
    );
  }, [layout, palette]);

  if (!chosen)
    return (
      <Missing
        message="Choose the columns to go from and to, and a value."
        height={height}
      />
    );
  if (!drawn)
    return <Missing message="Nothing goes anywhere here." height={height} />;

  const colorOf = (node: SankeyNode) =>
    (node.folded ? undefined : colors.get(node.label)) ?? palette.seriesNeutral;
  const amount = (value: number) => formatValue(value, options.format);
  const lit = (link: SankeyLink) =>
    !hovered ||
    (hovered.link
      ? hovered.link === link
      : link.source === hovered.node || link.target === hovered.node);
  const at = (event: React.PointerEvent) => {
    const frame = box.current!.getBoundingClientRect();
    return { x: event.clientX - frame.left, y: event.clientY - frame.top };
  };
  const select = (link: SankeyLink) => {
    if (!onSelect || !link.row) return;
    const row = link.row;
    onSelect(
      Object.fromEntries(columns.map((column, i) => [column.name, row[i]])),
    );
  };
  const band = (link: SankeyLink) => {
    const x0 = link.source.x + NODE_WIDTH;
    const x1 = link.target.x;
    const mid = (x0 + x1) / 2;
    return `M${x0},${link.y0}C${mid},${link.y0} ${mid},${link.y1} ${x1},${link.y1}`;
  };
  const tip = hovered && (
    <div
      className="viz-tip viz-sankey-tip"
      style={{
        ...palette.tooltip,
        ...(hovered.x > width / 2
          ? { right: width - hovered.x + 14 }
          : { left: hovered.x + 14 }),
        ...(hovered.y > height / 2
          ? { bottom: height - hovered.y + 10 }
          : { top: hovered.y + 10 }),
      }}
    >
      {hovered.link ? (
        <>
          <p className="viz-tip-label">
            {hovered.link.source.label} → {hovered.link.target.label}
          </p>
          <ul>
            <li>
              <i style={{ background: colorOf(hovered.link.source) }} />
              <span>
                {options.labels?.[encoding.value ?? ''] ?? encoding.value}
              </span>
              <b>{amount(hovered.link.value)}</b>
            </li>
          </ul>
        </>
      ) : (
        <>
          <p className="viz-tip-label">{hovered.node.label}</p>
          <ul>
            {(['target', 'source'] as const).map((end) => {
              const own = layout.links.filter(
                (link) => link[end] === hovered.node,
              );
              return own.length ? (
                <li key={end}>
                  <i style={{ background: colorOf(hovered.node) }} />
                  <span>
                    {end === 'source' ? 'to' : 'from'} {own.length}{' '}
                    {own.length === 1 ? 'other' : 'others'}
                  </span>
                  <b>{amount(own.reduce((sum, link) => sum + link.value, 0))}</b>
                </li>
              ) : null;
            })}
          </ul>
        </>
      )}
    </div>
  );

  return (
    <ChartFrame
      title={title}
      kind={chartLabel('sankey', [])}
      height={height}
      table={() => ({
        corner: encoding.x ?? 'From',
        columns: [encoding.row ?? 'To', encoding.value ?? 'Value'],
        rows: flows.slice(0, TABLE_ROWS).map((flow) => ({
          head: flow.from,
          cells: [flow.to, amount(flow.value)],
        })),
        note: cappedNote(flows.length, Math.min(flows.length, TABLE_ROWS)),
      })}
    >
      <div
        className="viz-sankey"
        ref={box}
        style={{ height }}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a drawn chart is SVG, which an <img> cannot hold
        role="img"
        aria-label={chartLabel(
          'sankey',
          flows.map((flow) => `${flow.from} to ${flow.to}`),
          title,
          'flows',
        )}
        onPointerLeave={() => setHovered(null)}
      >
        {width > 0 && (
          <svg width={width} height={height}>
            <g transform={`translate(${side},${TOP})`}>
              {layout.links.map((link) => (
                <path
                  key={`${link.source.id}\u0001${link.target.id}`}
                  d={band(link)}
                  fill="none"
                  stroke={colorOf(link.source)}
                  strokeWidth={Math.max(1, link.thickness)}
                  strokeOpacity={hovered ? (lit(link) ? 0.65 : 0.1) : 0.35}
                  style={onSelect && link.row ? { cursor: 'pointer' } : undefined}
                  onPointerMove={(event) =>
                    setHovered({ link, ...at(event) })
                  }
                  onClick={() => select(link)}
                />
              ))}
              {layout.nodes.map((node) => {
                const last = node.column === layout.columns - 1;
                const outside = node.column === 0 || last;
                const name = shortName(node.label, outside ? letters : 16);
                return (
                  <g
                    key={node.id}
                    onPointerMove={(event) =>
                      setHovered({ node, ...at(event) })
                    }
                  >
                    <rect
                      x={node.x}
                      y={node.y}
                      width={NODE_WIDTH}
                      height={node.height}
                      rx={Math.min(2, node.height / 2)}
                      fill={colorOf(node)}
                      stroke={palette.barStroke}
                      strokeWidth={palette.barStroke ? 1 : undefined}
                    />
                    <text
                      x={
                        node.column === 0 ? node.x - 7 : node.x + NODE_WIDTH + 7
                      }
                      y={node.y + node.height / 2}
                      textAnchor={node.column === 0 ? 'end' : 'start'}
                      dominantBaseline="central"
                      fontSize={FONT}
                      fontWeight={palette.axis.fontWeight}
                      fill={palette.axis.fill}
                      // Between two columns a name lies over the bands.
                      {...(outside
                        ? {}
                        : {
                            stroke: palette.surface,
                            strokeWidth: 3,
                            paintOrder: 'stroke',
                          })}
                    >
                      {name}
                      {roomy && outside && (
                        <tspan dx={6} fillOpacity={0.75}>
                          {amount(node.value)}
                        </tspan>
                      )}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}
        {tip}
      </div>
    </ChartFrame>
  );
}
