'use client';

import { Lock } from 'lucide-react';
import { useState } from 'react';

import type { Comparison } from '@/lib/viz/comparison';
import type { Encoding, Options, VisualizationConfig, VisualizationType } from '@/lib/viz/config';
import { hourWindow, rangeEndDay } from '@/lib/viz/range';
import { asText, filterRows } from '@/lib/viz/text';

import { Tile, type Freshness, type PanelStatus } from '../tile';
import { ago } from '../(studio)/time';
import { WhyValue } from './why-value';
import { placeholderData } from './placeholder';
import {
  Missing,
  VisualizationBody,
  numberFigure,
  type Column,
} from './visualization';
import { Change } from './change';
import { Figure } from './figure';
import { comparisonLine } from './kinds/comparison';

/**
 * A visualization in the dashboard's own tile: the same header, enlarge and
 * download controls, failure and partial flags as every panel on the page.
 */

export type WidgetPayload =
  | {
      state: 'ok';
      data: {
        queryVersion?: number | null;
        columns: Column[];
        rows: unknown[][];
        truncated: boolean;
        pending: boolean;
        comparison?: Comparison;
        networks: Array<{
          id: string;
          status: 'ready' | 'pending' | 'failed';
          stale: boolean;
          finishedAt: string | null;
          lastAttempt: { status: string; error: string | null } | null;
        }>;
      };
    }
  | { state: 'error'; error: { status: number; message: string } }
  | { state: 'loading' }
  /** Its query is private or archived: the reader sees the tile, not the data. */
  | { state: 'private' };

/** Bar heights for the stand-in shape behind a hidden tile: a plain silhouette. */
const SILHOUETTE = [38, 54, 46, 70, 62, 84, 58, 76, 66, 90, 72, 80];

/**
 * What a reader sees in place of a chart whose query they may not read: the
 * tile in its place and size, a blurred stand-in shape — not the data, which
 * never reached the page — and a label saying why.
 */
function HiddenBody({ height }: { height: number }) {
  return (
    <div className="tile-hidden" style={{ minHeight: Math.min(height, 220) }}>
      <div className="tile-hidden-shape" aria-hidden="true">
        {SILHOUETTE.map((size, index) => (
          <i key={index} style={{ height: `${size}%` }} />
        ))}
      </div>
      <p className="tile-hidden-label">
        <strong>
          <Lock size={13} aria-hidden="true" /> Hidden
        </strong>
        <small>Its data is not public.</small>
      </p>
    </div>
  );
}

export type ChartSpec = {
  type: VisualizationType;
  encoding: Encoding;
  options: Options;
};

function statusOf(payload: WidgetPayload): PanelStatus | undefined {
  if (payload.state === 'error')
    return { state: 'failed', reason: payload.error.message };
  if (payload.state !== 'ok') return undefined;
  const { networks } = payload.data;
  const missing = networks.filter((network) => network.status !== 'ready');
  if (payload.data.pending) {
    const failure = networks.find((network) => network.lastAttempt?.error)
      ?.lastAttempt?.error;
    return {
      state: failure ? 'failed' : 'pending',
      reason:
        failure ?? 'No saved result yet. Run the query to load data.',
    };
  }
  if (missing.length) {
    return {
      state: 'partial',
      reason: `No data from ${missing.map((network) => network.id).join(', ')}.`,
    };
  }
  return undefined;
}

const WHEN = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** How fresh the stored result behind a tile is: its newest run, and whether it is behind. */
function freshnessOf(payload: WidgetPayload): Freshness | undefined {
  if (payload.state !== 'ok') return undefined;
  const { networks } = payload.data;
  const finished = networks
    .map((network) => network.finishedAt)
    .filter((at): at is string => Boolean(at))
    .sort()
    .at(-1);
  if (!finished) return undefined;
  const failed = networks.some(
    (network) => network.lastAttempt?.status === 'failed',
  );
  const stale = networks.some((network) => network.stale);
  const at = WHEN.format(new Date(finished));
  return {
    state: failed ? 'failed' : stale ? 'stale' : 'fresh',
    label: `${failed ? 'Failed · ' : stale ? 'Stale · ' : ''}${ago(finished)}`,
    title: failed
      ? `The last run failed; showing the result from ${at}`
      : stale
        ? `Stored ${at}; its query changed since, and it reruns shortly`
        : `Stored ${at}`,
  };
}

/** The chart as an element Tile can clone at a larger height when enlarged. */
function Chart({
  spec,
  columns,
  rows,
  allRows,
  height = 260,
  title,
  rangeEnd,
  hours,
  onSelect,
}: {
  spec: ChartSpec;
  columns: Column[];
  rows: unknown[][];
  allRows?: unknown[][];
  height?: number;
  title?: string;
  rangeEnd?: string;
  hours?: { from: number; to: number };
  onSelect?: (row: Record<string, unknown>) => void;
}) {
  return (
    <VisualizationBody
      type={spec.type}
      encoding={spec.encoding}
      options={spec.options}
      columns={columns}
      rows={rows}
      allRows={allRows}
      height={height}
      title={title}
      rangeEnd={rangeEnd}
      hoursFrom={hours?.from}
      hoursTo={hours?.to}
      onSelect={onSelect}
    />
  );
}

export function WidgetTile({
  id,
  title,
  spec,
  payload: received,
  waiting,
  width,
  height,
  note,
  expanded,
  onExpand,
  onSelect,
  source,
  subtitle,
  busy,
  detailVars,
  detailConfig,
  detailChart,
  detailNetwork,
  detailSources,
  plain = false,
  onEmbed,
  onCode,
}: {
  id: string;
  /**
   * Draws the figure and nothing that reaches back into the app: no link to the
   * query, no "Why this value?". For a tile shown on another site, where there
   * is no session for those to use.
   */
  plain?: boolean;
  /** Adds "Embed…" to the tile's menu, for editors. */
  onEmbed?: () => void;
  /** Adds "Use in code…" to the tile's menu. */
  onCode?: () => void;
  title: string;
  source?: { href: string; label: string; resultsHref?: string };
  /** The query it is drawn from, shown muted after the title. */
  subtitle?: string;
  /**
   * `running`: its query is being run right now; `updating`: its chart is
   * being recomputed for new variables. Either shows in place of its age.
   */
  busy?: 'running' | 'updating';
  detailVars?: Record<string, string | undefined>;
  detailConfig?: VisualizationConfig;
  detailChart?: { id: string; updatedAt: string };
  detailNetwork?: string;
  detailSources?: string;
  spec: ChartSpec;
  payload: WidgetPayload;
  /**
   * Says what must be chosen before this tile has anything to show: a filter
   * it reads that is not set yet. The tile then shows empty, with this as its
   * message, whatever the payload holds.
   */
  waiting?: string;
  width: number;
  height: number;
  note?: string;
  expanded: string | null;
  onExpand: (id: string | null) => void;
  onSelect?: (row: Record<string, unknown>) => void;
}) {
  const payload: WidgetPayload =
    waiting && received.state !== 'private'
      ? {
          state: 'ok',
          data: {
            columns: [],
            rows: [],
            truncated: false,
            pending: false,
            networks: [],
          },
        }
      : received;
  const empty = waiting ?? 'No matching data. Try another filter or range.';
  // The text typed in a table's own filter box, which narrows the rows it shows.
  const [needle, setNeedle] = useState('');
  if (payload.state === 'private') {
    // Laid out like any tile, so it lines up with its neighbours; its actions
    // are hidden (viz.css): there is nothing to enlarge or download.
    return spec.type === 'number' ? (
      <Tile
        id={id}
        className={`private-tile metric span-${width}`}
        title={title}
        figure="Hidden"
        figureView={
          <span className="tile-hidden-figure">
            <span aria-hidden="true">888,888</span>
            <span className="tile-hidden-tag">
              <Lock size={12} aria-hidden="true" /> Hidden
            </span>
          </span>
        }
        note={<p>Its data is not public.</p>}
        menu
        expanded={expanded}
        onExpand={onExpand}
      />
    ) : (
      <Tile
        id={id}
        className={`private-tile service-chart span-${width}`}
        title={title}
        chart={<HiddenBody height={height} />}
        menu
        expanded={expanded}
        onExpand={onExpand}
      />
    );
  }
  const status = statusOf(payload);
  const data = payload.state === 'ok' ? payload.data : null;
  // A tile waiting for a filter draws made-up rows, blurred and labelled.
  const sample = waiting
    ? placeholderData(spec.type, spec.encoding, spec.options)
    : null;
  const columns = sample?.columns ?? data?.columns ?? [];
  const rows = sample?.rows ?? data?.rows ?? [];
  const searchable = spec.type === 'table' && !waiting && rows.length > 0;
  const term = searchable ? needle.trim().toLowerCase() : '';
  // Every cell is matched as the text the table shows, whatever the column.
  const shownRows = filterRows(rows, term);
  const details = <WhyValue data={waiting ? null : data} title={title} query={subtitle} source={source} vars={detailVars ?? {}} config={detailConfig} chart={spec.type === 'number' ? detailChart : undefined} network={detailNetwork} sources={detailSources} busy={busy} />;
  const csv = data && !waiting
    ? () => [
        columns.map((column) => column.name),
        ...rows.map((row) => row.map(asText)),
      ]
    : undefined;
  // Its own last run can say it is running too, before the page next asks.
  const running =
    busy === 'running' ||
    (payload.state === 'ok' &&
      payload.data.networks.some(
        (network) => network.lastAttempt?.status === 'running',
      ));
  const className = `span-${width}${busy === 'updating' ? ' is-updating' : ''}`;
  const freshness: Freshness | undefined = running
    ? {
        state: 'running',
        label: 'Running…',
        title: 'Its query is being run now; the chart redraws when it is done',
      }
    : busy === 'updating'
      ? {
          state: 'updating',
          label: 'Updating…',
          title: 'Recomputing this chart for the new selection',
        }
      : freshnessOf(payload);

  if (spec.type === 'number') {
    const { figure, unit, note: derived } = numberFigure(
      spec.encoding,
      spec.options,
      columns,
      rows,
    );
    const text = data && !rows.length ? empty : derived;
    const change = data
      ? comparisonLine(
          spec.encoding,
          spec.options,
          columns,
          rows,
          data.comparison,
        )
      : null;
    // The whole line, for the tooltip of a clipped one and for the image.
    const full = [change?.text, text].filter(Boolean).join(' · ');
    if (waiting)
      return (
        <Tile
          id={id}
          className={`metric is-waiting ${className}`}
          title={title}
          figure={figure}
          figureUnit={unit}
          figureView={
            <span className="tile-hidden-figure">
              <span aria-hidden="true">
                <Figure figure={figure} unit={unit} />
              </span>
              <span className="tile-hidden-tag">{waiting}</span>
            </span>
          }
          about={note}
          noteText={note}
          menu
          expanded={expanded}
          onExpand={onExpand}
        />
      );
    return (
      <Tile
        id={id}
        className={`metric ${className}`}
        title={title}
        status={status}
        figure={payload.state === 'loading' ? '…' : figure}
        figureUnit={payload.state === 'loading' ? undefined : unit}
        note={
          full ? (
            <p title={change ? `${full}\n${change.title}` : full}>
              {change && <Change line={change} />}
              {change && text && ' · '}
              {text}
            </p>
          ) : undefined
        }
        about={note}
        noteText={[full, note].filter(Boolean).join(' · ')}
        rows={csv}
        source={plain ? undefined : source}
        details={plain ? undefined : details}
        subtitle={subtitle}
        freshness={freshness}
        menu
        onEmbed={onEmbed}
        onCode={onCode}
        expanded={expanded}
        onExpand={onExpand}
      />
    );
  }

  const body =
    payload.state === 'loading' ? (
      <Missing message="Loading…" height={height} />
    ) : data && !rows.length ? (
      <Missing message={empty} height={height} />
    ) : term && !shownRows.length ? (
      <Missing message={`No row contains “${needle.trim()}”.`} height={height} />
    ) : (
      <Chart
        spec={spec}
        columns={columns}
        rows={shownRows}
        allRows={rows}
        height={height}
        title={title}
        rangeEnd={rangeEndDay(
          detailConfig?.steps,
          detailVars ?? {},
          detailConfig?.sql,
        )}
        hours={hourWindow(detailConfig, detailVars ?? {})}
        onSelect={onSelect}
      />
    );
  const isTable = spec.type === 'table';
  if (waiting) {
    const veiled = (
      <div className="tile-waiting">
        <div className="tile-waiting-body" aria-hidden="true">
          {body}
        </div>
        <p className="tile-hidden-label">
          <strong>{waiting}</strong>
        </p>
      </div>
    );
    return (
      <Tile
        id={id}
        className={`${isTable ? 'table-card' : 'service-chart'} is-waiting ${className}`}
        title={title}
        chart={isTable ? undefined : veiled}
        about={note}
        menu
        expanded={expanded}
        onExpand={onExpand}
      >
        {isTable ? veiled : undefined}
      </Tile>
    );
  }
  return (
    <Tile
      id={id}
      className={`${isTable ? 'table-card' : 'service-chart'} ${className}`}
      title={title}
      status={status}
      chart={isTable ? undefined : body}
      rows={csv}
      rowCount={isTable ? shownRows.length : undefined}
      rowTotal={term ? rows.length : undefined}
      search={
        searchable
          ? { value: needle, onChange: setNeedle, placeholder: 'Filter rows…' }
          : undefined
      }
      about={note}
      source={plain ? undefined : source}
      details={plain ? undefined : details}
      subtitle={subtitle}
      freshness={freshness}
      menu
      onEmbed={onEmbed}
      onCode={onCode}
      expanded={expanded}
      onExpand={onExpand}
    >
      {isTable ? body : undefined}
    </Tile>
  );
}
