'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { asText } from '@/lib/viz/text';

import { usePalette } from '../../style';
import { cappedNote, chartLabel, TABLE_ROWS } from '../chart-table';
import { formatValue, toNumber } from '../format';
import { layoutSides, MOST_SIDES, groupsOf, type SideNode } from '../sankey-sides';
import {
  groupColumns,
  layoutSankey,
  mergeFlows,
  NODE_WIDTH,
  shortName,
  type Flow,
} from '../sankey';
import { ChartFrame } from './chart-frame';
import { Missing, index, type VisualizationProps } from './shared';

/** Room above for the button that shows the table, and a little under. */
const TOP = 26;
const BOTTOM = 6;
const FONT = 12;
/** About how wide a character of the labels is, on the wide side. */
const CHARACTER = 7.4;

/** A name as it is drawn: in a column, or on a side when it has a `turn`. */
type Node = {
  id: string;
  label: string;
  group: string | undefined;
  folded: number;
  value: number;
  x: number;
  y: number;
  length: number;
  turn?: number;
  place: 'first' | 'between' | 'last';
};

type Link = {
  source: Node;
  target: Node;
  value: number;
  row: unknown[] | null;
  path: string;
  thickness: number;
};

type Hovered = { x: number; y: number } & (
  | { node: Node; link?: undefined }
  | { link: Link; node?: undefined }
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
  const fromGroupAt = index(columns, encoding.fromGroup);
  const toGroupAt = index(columns, encoding.toGroup);
  const grouped = fromGroupAt >= 0 && toGroupAt >= 0;
  const chosen = fromAt >= 0 && toAt >= 0 && valueAt >= 0;

  const flows = useMemo<Flow[]>(
    () =>
      chosen
        ? mergeFlows(
            rows.map((row) => ({
              from: asText(row[fromAt] ?? 'none'),
              to: asText(row[toAt] ?? 'none'),
              value: toNumber(row[valueAt]) ?? 0,
              ...(grouped
                ? {
                    fromGroup: asText(row[fromGroupAt] ?? 'none'),
                    toGroup: asText(row[toGroupAt] ?? 'none'),
                  }
                : {}),
              row,
            })),
          )
        : [],
    [chosen, grouped, rows, fromAt, toAt, valueAt, fromGroupAt, toGroupAt],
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

  const groups = useMemo(
    () => (grouped ? groupsOf(flows) : []),
    [grouped, flows],
  );
  const sided = groups.length > 1 && !groupColumns(flows);

  // Names stand outside the outer columns, with their amount when it fits.
  const { nodes, links, letters, roomy } = useMemo(() => {
    const room = height - TOP - BOTTOM;
    const most = (texts: string[]) =>
      Math.max(0, ...texts.map((text) => text.length));
    if (sided) {
      const name = Math.min(
        most(flows.flatMap((flow) => [flow.from, flow.to].map((text) => shortName(text, 16)))),
        16,
      );
      const layout = layoutSides(flows, {
        width,
        height: room,
        label: name * CHARACTER + NODE_WIDTH + 8,
      });
      const drawnAs = new Map<SideNode, Node>(
        layout.nodes.map((node) => [node, { ...node, place: 'last' }]),
      );
      return {
        nodes: [...drawnAs.values()],
        links: layout.links.map((link): Link => ({
          ...link,
          source: drawnAs.get(link.source)!,
          target: drawnAs.get(link.target)!,
        })),
        letters: name,
        roomy: false,
      };
    }
    // Which names are drawn does not depend on the width, only where they are.
    const { nodes: named } = layoutSankey(flows, { width: 100, height: room });
    const name = most(named.map((node) => shortName(node.label, 32)));
    const figure =
      1 + most(named.map((node) => formatValue(node.value, options.format)));
    const fits = (name + figure) * CHARACTER + 8 <= width * 0.25;
    const beside = Math.min(
      width * 0.28,
      (name + (fits ? figure : 0)) * CHARACTER + 8,
    );
    const layout = layoutSankey(flows, {
      width: width - beside * 2,
      height: room,
    });
    const drawnAs = new Map(
      layout.nodes.map((node): [typeof node, Node] => [
        node,
        {
          ...node,
          x: node.x + beside,
          length: node.height,
          place:
            node.column === 0
              ? 'first'
              : node.column === layout.columns - 1
                ? 'last'
                : 'between',
        },
      ]),
    );
    return {
      nodes: [...drawnAs.values()],
      links: layout.links.map((link): Link => {
        const x0 = beside + link.source.x + NODE_WIDTH;
        const x1 = beside + link.target.x;
        const mid = (x0 + x1) / 2;
        return {
          source: drawnAs.get(link.source)!,
          target: drawnAs.get(link.target)!,
          value: link.value,
          row: link.row,
          thickness: link.thickness,
          path: `M${x0},${link.y0}C${mid},${link.y0} ${mid},${link.y1} ${x1},${link.y1}`,
        };
      }),
      letters: Math.floor((beside - 8) / CHARACTER) - (fits ? figure : 0),
      roomy: fits,
    };
  }, [flows, sided, width, height, options.format]);

  // A name has one colour wherever it stands. Past the distinct ones, and for
  // names that only receive, blocks are neutral. With groups, the group has it.
  const colors = useMemo(() => {
    const sent = new Map<string, number>();
    for (const { source, value } of links)
      if (!source.folded)
        sent.set(source.label, (sent.get(source.label) ?? 0) + value);
    const names = groups.length
      ? groups
      : [...sent.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    return new Map(
      names
        .slice(0, palette.categorical.length)
        .map((name, at) => [name, palette.categorical[at]]),
    );
  }, [links, groups, palette]);

  if (!chosen)
    return (
      <Missing
        message="Choose the columns to go from and to, and a value."
        height={height}
      />
    );
  if (!drawn)
    return <Missing message="Nothing goes anywhere here." height={height} />;
  if (sided && groups.length > MOST_SIDES)
    return (
      <Missing
        message={`These are ${groups.length} groups; at most ${MOST_SIDES} can be drawn.`}
        height={height}
      />
    );

  const colorOf = (node: Node) =>
    (groups.length
      ? colors.get(node.group ?? '')
      : node.folded
        ? undefined
        : colors.get(node.label)) ?? palette.seriesNeutral;
  const named = (node: Node) =>
    groups.length ? `${node.group} ${node.label}` : node.label;
  const amount = (value: number) => formatValue(value, options.format);
  const lit = (link: Link) =>
    !hovered ||
    (hovered.link
      ? hovered.link === link
      : link.source === hovered.node || link.target === hovered.node);
  const at = (event: React.PointerEvent) => {
    const frame = box.current!.getBoundingClientRect();
    return { x: event.clientX - frame.left, y: event.clientY - frame.top };
  };
  const select = (link: Link) => {
    if (!onSelect || !link.row) return;
    const row = link.row;
    onSelect(
      Object.fromEntries(columns.map((column, i) => [column.name, row[i]])),
    );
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
            {named(hovered.link.source)} → {named(hovered.link.target)}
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
          <p className="viz-tip-label">{named(hovered.node)}</p>
          <ul>
            {(['target', 'source'] as const).map((end) => {
              const own = links.filter(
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
          head: grouped ? `${flow.fromGroup} ${flow.from}` : flow.from,
          cells: [
            grouped ? `${flow.toGroup} ${flow.to}` : flow.to,
            amount(flow.value),
          ],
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
        {groups.length > 0 && (
          <ul className="viz-sankey-groups" aria-label="Groups">
            {groups.map((group) => (
              <li key={group}>
                <i style={{ background: colors.get(group) }} />
                {group}
              </li>
            ))}
          </ul>
        )}
        {width > 0 && (
          <svg width={width} height={height}>
            <g transform={`translate(0,${TOP})`}>
              {links.map((link) => (
                <path
                  key={`${link.source.id}\u0001${link.target.id}`}
                  d={link.path}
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
              {nodes.map((node) => {
                const outside = node.place !== 'between';
                const first = node.place === 'first';
                // On a side a name points outwards, and is never upside down.
                const flipped = node.turn !== undefined && Math.abs(node.turn) > 90.5;
                const middle = node.turn === undefined ? node.y + node.length / 2 : 0;
                const before = first || flipped;
                const beside = node.turn === undefined ? node.x : 0;
                const name = shortName(node.label, outside ? letters : 16);
                return (
                  <g
                    key={node.id}
                    transform={
                      node.turn === undefined
                        ? undefined
                        : `translate(${node.x},${node.y}) rotate(${node.turn})`
                    }
                    onPointerMove={(event) =>
                      setHovered({ node, ...at(event) })
                    }
                  >
                    <rect
                      x={beside}
                      y={middle - node.length / 2}
                      width={NODE_WIDTH}
                      height={node.length}
                      rx={Math.min(2, node.length / 2)}
                      fill={colorOf(node)}
                      stroke={palette.barStroke}
                      strokeWidth={palette.barStroke ? 1 : undefined}
                    />
                    <text
                      x={
                        first
                          ? beside - 7
                          : (beside + NODE_WIDTH + 7) * (flipped ? -1 : 1)
                      }
                      y={middle}
                      transform={flipped ? 'rotate(180)' : undefined}
                      textAnchor={before ? 'end' : 'start'}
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
