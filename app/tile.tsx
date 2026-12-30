'use client';

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import {
  Braces,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Code2,
  Download,
  Loader2,
  Maximize,
  MoreHorizontal,
  Search,
  Link2,
  X,
} from 'lucide-react';

import { csvCell } from '@/lib/csv';
import type { Palette } from './chart-theme';
import { Figure } from './viz/figure';
import { PagerSlot } from './viz/pager';
import { TitleNote } from './viz/title-note';
import { figureChars, unitSuffix } from './viz/kinds/number';
import { usePalette } from './style';


/**
 * Whether what a tile shows is whole: `partial` when some of its sources
 * answered and others did not, `failed` when none did.
 */
export type PanelStatus = {
  state: 'ok' | 'partial' | 'failed' | 'pending';
  reason: string | null;
};

/** One legend entry, shared by the rendered legend and the exported image. */
export type LegendEntry = {
  color: string;
  label: string;
  dashed?: boolean;
  /** A key can visually declare the axis its series reads against. */
  align?: 'left' | 'right';
};

/*
 * The series colour is handed to CSS as a custom property rather than as a
 * finished `background`, so the stylesheet decides what shape a swatch is: a
 * rule in the editorial style, a block in the heavy one. Setting `background`
 * inline would have pinned that decision here, and a style that draws swatches
 * as outlined blocks could then only blank them out, losing the colour that is
 * the whole point of a key.
 */
function ChartLegend({ items }: { items: LegendEntry[] }) {
  const left = items.filter((item) => item.align !== 'right');
  const right = items.filter((item) => item.align === 'right');
  const group = (entries: LegendEntry[]) =>
    entries.map((item) => (
      <span key={item.label} className="legend-item">
        <i
          className={item.dashed ? 'dashed' : undefined}
          style={{ '--swatch': item.color } as CSSProperties}
        />
        {item.label}
      </span>
    ));
  return (
    <div className="legend">
      <div className="legend-group">{group(left)}</div>
      {right.length > 0 && <div className="legend-group right">{group(right)}</div>}
    </div>
  );
}

function slug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgText(
  text: string,
  x: number,
  y: number,
  font: string,
  fill: string,
  extra: Record<string, string> = {},
) {
  const node = document.createElementNS(SVG_NS, 'text');
  node.setAttribute('x', String(x));
  node.setAttribute('y', String(y));
  node.setAttribute('font-family', font);
  node.setAttribute('fill', fill);
  for (const [key, value] of Object.entries(extra))
    node.setAttribute(key, value);
  node.textContent = text;
  return node;
}

function svgRect(x: number, y: number, w: number, h: number, fill: string) {
  const node = document.createElementNS(SVG_NS, 'rect');
  node.setAttribute('x', String(x));
  node.setAttribute('y', String(y));
  node.setAttribute('width', String(w));
  node.setAttribute('height', String(h));
  node.setAttribute('fill', fill);
  return node;
}

/**
 * Rasterises a composed SVG to a PNG.
 *
 * The size is set on the SVG itself rather than by scaling the canvas context. It
 * matters: a browser rasterises an SVG at the size the element declares, so
 * drawing it small and scaling the canvas up enlarges a finished bitmap and the
 * result is soft. Declaring the full pixel size makes the browser re-render the
 * vector at that size, which is what makes the export sharp.
 */
async function rasterise(
  svg: SVGSVGElement,
  width: number,
  height: number,
  name: string,
) {
  const scale = Math.min(
    4,
    Math.max(2, Math.ceil(globalThis.devicePixelRatio || 1) * 2),
  );
  svg.setAttribute('width', String(width * scale));
  svg.setAttribute('height', String(height * scale));

  const markup = new XMLSerializer().serializeToString(svg);
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('could not rasterise'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  });

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  );
  if (blob) save(blob, `${name}.png`);
}

/**
 * Exports a chart as a PNG.
 *
 * The chart is already vector, so this composes a slightly larger SVG carrying the
 * background, title and legend, then rasterises that at several device pixels per
 * CSS pixel. One thing does not survive the copy — an SVG carries no cascade from
 * the page — so the font is declared on the clone, or every label renders as the
 * default serif.
 */
async function exportChart(
  frame: HTMLElement | null,
  title: string,
  palette: Palette,
  legend: LegendEntry[] = [],
) {
  // The frame holds icons too (the "show as table" toggle comes first), so the
  // first `svg` is not necessarily the chart: skip every one inside a control.
  const source = Array.from(frame?.querySelectorAll('svg') ?? []).find(
    (candidate) => !candidate.closest('button, a'),
  );
  if (!source) return;
  const faces = palette.faces;

  const { width, height } = source.getBoundingClientRect();
  const clone = source.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.style.fontFamily = faces.sans;

  const pad = 24;
  const perRow = Math.max(1, Math.floor(width / 190));
  const legendRows = legend.length ? Math.ceil(legend.length / perRow) : 0;
  const head = 34 + (legendRows ? legendRows * 20 + 8 : 0);

  const totalWidth = width + pad * 2;
  const totalHeight = height + pad * 2 + head;
  const out = document.createElementNS(SVG_NS, 'svg');
  out.setAttribute('xmlns', SVG_NS);
  // The viewBox stays in logical units; `rasterise` sets the pixel size.
  out.setAttribute('viewBox', `0 0 ${totalWidth} ${totalHeight}`);
  out.append(svgRect(0, 0, totalWidth, totalHeight, palette.surface));
  out.append(
    svgText(title, pad, pad + 12, faces.display, palette.ink, {
      'font-size': '17',
    }),
  );

  legend.forEach((item, index) => {
    const x = pad + (index % perRow) * 190;
    const y = pad + 34 + Math.floor(index / perRow) * 20;
    // A style that outlines its marks gets a block; one that does not, a rule.
    const swatch = palette.barStroke
      ? svgRect(x, y - 6, 20, 12, item.color)
      : svgRect(x, y - 1, 20, 2, item.color);
    if (palette.barStroke) {
      swatch.setAttribute('stroke', palette.barStroke);
      swatch.setAttribute('stroke-width', String(palette.barStrokeWidth));
    }
    out.append(swatch);
    out.append(
      svgText(item.label, x + 28, y + 4, faces.sans, palette.muted, {
        'font-size': '12',
      }),
    );
  });

  const group = document.createElementNS(SVG_NS, 'g');
  group.setAttribute('transform', `translate(${pad}, ${pad + head})`);
  group.append(clone);
  out.append(group);

  await rasterise(out, totalWidth, totalHeight, slug(title));
}

/**
 * Exports a number tile as a PNG.
 *
 * A number tile is a label, a figure and a note, so the image reproduces them with
 * the same faces and colours the page uses rather than rasterising the DOM.
 */
async function exportFigure(
  title: string,
  figure: string,
  unit: string,
  note: string,
  palette: Palette,
) {
  const faces = palette.faces;
  const width = 520;
  const height = 240;
  const pad = 34;

  const out = document.createElementNS(SVG_NS, 'svg');
  out.setAttribute('xmlns', SVG_NS);
  out.setAttribute('viewBox', `0 0 ${width} ${height}`);
  out.append(svgRect(0, 0, width, height, palette.surface));
  out.append(
    svgText(title.toUpperCase(), pad, pad, faces.sans, palette.muted, {
      'font-size': '10',
      'letter-spacing': '1.4',
    }),
  );
  // With a unit the line is longer, so it is sized to stay inside the image.
  const size = unit
    ? Math.min(68, (width - pad * 2) / ((figure.length + unitSuffix(unit).length * 0.55) * 0.64))
    : 68;
  const value = svgText(figure, pad, pad + 92, faces.display, palette.ink, {
    'font-size': String(size),
  });
  if (unit) {
    const suffix = document.createElementNS(SVG_NS, 'tspan');
    suffix.setAttribute('font-size', String(size / 2));
    suffix.setAttribute('fill', palette.muted);
    suffix.textContent = unitSuffix(unit);
    value.append(suffix);
  }
  out.append(value);
  if (note) {
    out.append(
      svgText(note, pad, height - pad, faces.sans, palette.muted, {
        'font-size': '12',
      }),
    );
  }

  await rasterise(out, width, height, slug(title));
}

/** Serialises rows to CSV. Data panels export their data, not a picture of it. */
function exportCsv(rows: string[][], title: string) {
  const csv = rows
    .map((row) => row.map(csvCell).join(','))
    .join('\n');
  save(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    `${slug(title)}.csv`,
  );
}

export type TileProps = {
  id: string;
  title: string;
  eyebrow?: string;
  badge?: ReactNode;
  /** Row count shown beside the search, as a table's own summary of itself. */
  rowCount?: number;
  /** All the rows, when the count shown is a filtered part of them. */
  rowTotal?: number;
  /** Filter box under the table, for the table variants. */
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
  };
  /**
   * Whether the data behind this tile arrived.
   *
   * A tile with nothing in it says nothing about why. `failed` replaces the body
   * with the reason so an outage is never mistaken for a quiet week; `partial`
   * leaves the figures up — they are real — and flags what is missing from them.
   */
  status?: PanelStatus;
  legend?: LegendEntry[];
  /**
   * Whether the legend belongs in the card header. Off for charts that share
   * one key with a neighbour rather than repeating it — but the data is still
   * carried, so the dialog and the export can use it.
   */
  showLegend?: boolean;
  /** Plain-text note, drawn into the exported image of a number tile. */
  noteText?: string;
  note?: ReactNode;
  /** What the tile shows, in words: behind its title, and in full when enlarged. */
  about?: string;
  /** Rendered under the body: pagers and the like. */
  footer?: ReactNode;
  className?: string;
  /** Number variant. */
  figure?: string;
  /** Drawn smaller after the figure. */
  figureUnit?: string;
  /** Shown in place of `figure` when the figure itself must not be shown. */
  figureView?: ReactNode;
  /** Chart variant: cloned at a taller height when enlarged, exported as PNG. */
  chart?: ReactElement<{ height?: number }>;
  /** Exported as CSV when supplied, for the number and table variants. */
  rows?: () => string[][];
  children?: ReactNode;
  /** Where the figure comes from: its title and an action link there. */
  source?: { href: string; label: string };
  /** Information about the data behind the displayed value. */
  details?: ReactNode;
  /** Shown muted after the title: the query the figure is drawn from. */
  subtitle?: string;
  /** How fresh the data is, as a pill in the tile's footer. */
  freshness?: Freshness;
  /**
   * The actions (source, download, enlarge) in a `•••` menu in a footer row,
   * with the freshness pill, rather than floating over the tile's corner.
   */
  menu?: boolean;
  /** Adds "Embed…" to the menu: makes links that show this tile on another site. */
  onEmbed?: () => void;
  /** Adds "Use in code…" to the menu: how a script reads these rows. */
  onCode?: () => void;
  expanded: string | null;
  onExpand: (id: string | null) => void;
};

export type Freshness = {
  state: 'fresh' | 'stale' | 'failed' | 'running' | 'updating';
  /** Short: `11h ago`. */
  label: string;
  /** Long, for the tooltip. */
  title: string;
};

function FreshnessPill({ freshness }: { freshness: Freshness }) {
  const busy = freshness.state === 'running' || freshness.state === 'updating';
  const Icon = busy
    ? Loader2
    : freshness.state === 'fresh'
      ? CheckCircle2
      : freshness.state === 'stale'
        ? Clock
        : AlertTriangle;
  return (
    <span
      className={`tile-fresh ${freshness.state}`}
      title={freshness.title}
      role={busy ? 'status' : undefined}
    >
      <span className="tile-fresh-label">{freshness.label}</span>
      <Icon size={13} aria-hidden="true" />
    </span>
  );
}

/** The `•••` button and its list, closing on a click elsewhere. */
function TileMenu({ children, label }: { children: ReactNode; label: string }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div className="tile-menu" ref={anchor}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {open && (
        // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- closes the menu after any choice; the choices are the buttons inside
        <div className="tile-menu-list" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * The one panel every figure on the page is built from.
 *
 * A number, a chart and a table are variants of the same tile rather than three
 * separate layouts: each gets the same header, the same legend slot, and the same
 * pair of controls to enlarge it and to export it. What "export" produces depends
 * on the variant — a chart is a picture, everything else is its data — but where
 * the control lives and what it looks like does not.
 */
/** The window's height, so an enlarged table can use all of it. */
const watchViewport = (notify: () => void) => {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
};
const viewportHeight = () => window.innerHeight;
const SERVER_VIEWPORT = 800;

export function Tile({
  id,
  title,
  eyebrow,
  badge,
  rowCount,
  rowTotal,
  search,
  status,
  legend,
  showLegend = true,
  note,
  about,
  noteText,
  footer,
  className,
  figure,
  figureUnit = '',
  figureView,
  chart,
  rows,
  children,
  source,
  details,
  subtitle,
  freshness,
  menu = false,
  onEmbed,
  onCode,
  expanded,
  onExpand,
}: TileProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const detailsDialog = useRef<HTMLDialogElement>(null);
  const ids = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [frameHeight, setFrameHeight] = useState<number | null>(null);
  const palette = usePalette();
  const open = expanded === id;
  const viewport = useSyncExternalStore(
    watchViewport,
    viewportHeight,
    () => SERVER_VIEWPORT,
  );
  // A table is for lots of rows: enlarged, it takes the whole window.
  const wide = !chart && figure === undefined && isValidElement(children);

  useEffect(() => {
    const node = frame.current;
    if (!node?.closest('.dashboard-cell')) return;
    const measure = () => {
      const legend = node.querySelector<HTMLElement>('.viz-legend');
      const plot = node.querySelector<HTMLElement>('.viz-plot');
      const below = legend && plot && legend.offsetTop >= plot.offsetTop + plot.offsetHeight;
      // clientHeight rounds, so a 299.6px frame reads 300 and the chart drawn
      // into it overflows. Floor the layout height (getBoundingClientRect would
      // also pick up transforms, such as the scale on a newly added cell).
      const available = Math.floor(parseFloat(getComputedStyle(node).height));
      const height = available - (below ? legend.offsetHeight + 8 : 0);
      if (height > 0) setFrameHeight(height);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [chart, children]);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  // Read the ref inside the handler, never while rendering.
  const isNumber = figure !== undefined;
  const broken = status?.state === 'failed' || status?.state === 'pending';
  // Nothing to export from a tile whose query never returned.
  const canDownload = Boolean(chart || rows || isNumber) && !broken;
  const download = () => {
    if (chart) void exportChart(frame.current, title, palette, legend);
    else if (isNumber)
      void exportFigure(title, figure, figureUnit, noteText ?? '', palette);
    else if (rows) exportCsv(rows(), title);
  };

  const unavailable = (
    <div className="tile-unavailable">
      <AlertTriangle size={18} aria-hidden="true" />
      <p>
        {status?.reason ?? 'This panel could not be loaded.'}
        {source && <> <Link href={source.href}>Open query</Link></>}
      </p>
    </div>
  );

  const flag = status && status.state !== 'ok' && (
    <span
      className={`tile-flag ${status.state}`}
      title={status.reason ?? undefined}
    >
      <AlertTriangle size={11} aria-hidden="true" />
      {status.state === 'failed' ? 'unavailable' : status.state === 'pending' ? 'waiting for data' : 'partial'}
    </span>
  );

  const [pagerSlot, setPagerSlot] = useState<HTMLElement | null>(null);
  const body = (
    <div className="chart-frame" ref={frame}>
      {broken
        ? unavailable
        : frameHeight && chart
          ? cloneElement(chart, { height: frameHeight })
          : frameHeight && isValidElement<{ height?: number }>(children)
            ? cloneElement(children, { height: frameHeight })
            : (chart ?? children)}
    </div>
  );

  // A table has a footer strip, so the controls join it and cannot overlap the
  // pager. A chart has none, so they float over its bottom-right corner.
  const hasFoot = Boolean(search || footer || rowCount !== undefined);
  const name = source ? (
    <Link
      className="tile-title-link"
      href={source.href}
      // The browser's own tooltip would cover the note.
      title={about ? undefined : source.label}
    >
      {title}
    </Link>
  ) : (
    title
  );
  const heading = about ? (
    <TitleNote title={title} note={about}>
      {name}
    </TitleNote>
  ) : (
    name
  );
  // The query, download and embed actions, shared by the menu and the enlarged
  // modal; `enlarge` sits before the embed action when given.
  const sharedActions = (
    embed: (() => void) | undefined,
    code: (() => void) | undefined,
    enlarge?: ReactNode,
  ) => (
    <>
      {source && (
        <Link href={source.href} title={source.label}>
          <Code2 size={14} aria-hidden="true" /> Open the query
        </Link>
      )}
      {canDownload && (
        <button type="button" onClick={download}>
          <Download size={14} aria-hidden="true" />
          {chart ? 'Download image' : 'Download data'}
        </button>
      )}
      {enlarge}
      {embed && (
        <button type="button" onClick={embed}>
          <Link2 size={14} aria-hidden="true" /> Embed…
        </button>
      )}
      {code && (
        <button type="button" onClick={code}>
          <Braces size={14} aria-hidden="true" /> Use in code…
        </button>
      )}
    </>
  );
  const enlarge = (
    <button type="button" onClick={() => onExpand(id)}>
      <Maximize size={14} aria-hidden="true" /> Enlarge
    </button>
  );
  const menuActions = (
    <TileMenu label={`More on ${title}`}>
      {details && <button type="button" onClick={() => detailsDialog.current?.showModal()}>
        <Search size={14} aria-hidden="true" /> Why this value?
      </button>}
      {sharedActions(onEmbed, onCode, enlarge)}
    </TileMenu>
  );
  const statusStrip =
    flag || freshness ? (
      <div className="tile-status">
        {flag}
        {freshness && <FreshnessPill freshness={freshness} />}
      </div>
    ) : null;
  const metaActions = (
    <div className="tile-meta-actions">
      {className?.includes('table-card') && (
        <button type="button" className="tile-expand" aria-label={`Enlarge ${title}`} title="Enlarge table" onClick={() => onExpand(id)}>
          <Maximize size={14} aria-hidden="true" />
        </button>
      )}
      {menuActions}
    </div>
  );
  const meta = (
    <div className="tile-meta">
      {statusStrip ?? <span />}
      {metaActions}
    </div>
  );
  const sub =
    subtitle && subtitle.trim().toLowerCase() !== title.trim().toLowerCase() ? (
      <small className="tile-subtitle">{subtitle}</small>
    ) : null;
  const actions = menu ? meta : (
    <div className="chart-actions">
      {source && (
        <Link
          className="tile-source"
          href={source.href}
          aria-label={source.label}
          title={source.label}
        >
          <Code2 size={14} aria-hidden="true" />
        </Link>
      )}
      {canDownload && (
        <button
          type="button"
          onClick={download}
          aria-label={`Download ${title}`}
          title={`Download ${title}`}
        >
          <Download size={14} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        onClick={() => onExpand(id)}
        aria-label={`Enlarge ${title}`}
        title={`Enlarge ${title}`}
      >
        <Maximize size={14} aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <div className={`chart-card ${menu ? 'menu-mode' : ''} ${className ?? ''}`}>
      {isNumber ? (
        <>
          <span>
            {heading}
            {sub}
            {!menu && flag}
          </span>
          <strong style={{ '--figure-chars': figureChars(figure, figureUnit) } as CSSProperties}>{figureView ?? (details ? <button type="button" className="metric-value-detail" title="Why this value?" aria-label={`Why is ${title} ${figure}${unitSuffix(figureUnit)}?`} onClick={() => detailsDialog.current?.showModal()}><Figure figure={figure} unit={figureUnit} /></button> : <Figure figure={figure} unit={figureUnit} />)}</strong>
          {broken ? (
            <p className="metric-unavailable">
              {status?.reason}
              {source && <> <Link href={source.href}>Open query</Link></>}
            </p>
          ) : (
            note
          )}
        </>
      ) : (
        <>
          <div className="chart-title">
            <div>
              {eyebrow && <span>{eyebrow}</span>}
              <h3>
                {heading}
                {sub}
              </h3>
            </div>
            {!menu && flag}
            {badge}
          </div>
          <PagerSlot value={pagerSlot}>{body}</PagerSlot>
          {showLegend && legend && legend.length > 0 && (
            <div className="tile-legend">
              <ChartLegend items={legend} />
            </div>
          )}
          {!broken && note}
          {(search || footer || rowCount !== undefined) && (
            <div className="tile-foot">
              {/* The pill is the foot's first item, in the bottom left corner as
                  on every other tile; the filter and the row count follow it. */}
              {menu && statusStrip}
              {search && (
                <label className="tile-search">
                  <Search size={13} aria-hidden="true" />
                  <span className="sr-only">Search {title}</span>
                  <input
                    type="search"
                    value={search.value}
                    placeholder={search.placeholder ?? 'Search…'}
                    onChange={(event) => search.onChange(event.target.value)}
                  />
                </label>
              )}
              {/* After the filter, so the box keeps its place while the count changes length. */}
              {rowCount !== undefined && (
                <span className="tile-rows">
                  {new Intl.NumberFormat('en-US').format(rowCount)}
                  {rowTotal !== undefined &&
                    ` of ${new Intl.NumberFormat('en-US').format(rowTotal)}`}{' '}
                  rows
                </span>
              )}
              <div className="tile-foot-end">
                {footer}
                <span className="tile-pager" ref={setPagerSlot} />
                {menu ? metaActions : actions}
              </div>
            </div>
          )}
        </>
      )}

      {!hasFoot && actions}
      {details && <dialog ref={detailsDialog} className="modal tile-details-modal" aria-labelledby={`${ids}-about`}>
        <div className="modal-head"><h2 id={`${ids}-about`}>About {title}</h2><button type="button" aria-label="Close" onClick={() => detailsDialog.current?.close()}><X size={16} aria-hidden="true" /></button></div>
        <div className="modal-body">{details}</div>
      </dialog>}
      <dialog
        ref={dialog}
        className={`modal${wide ? ' is-wide' : ''}`}
        aria-labelledby={`${ids}-title`}
        onClose={() => onExpand(null)}
      >
        <div className="modal-head">
          <h2 id={`${ids}-title`}>{title}</h2>
          <div className="modal-actions">
            {sharedActions(
              onEmbed &&
                (() => {
                  // One dialog at a time: the embed dialog opens over the page.
                  onExpand(null);
                  onEmbed();
                }),
              onCode &&
                (() => {
                  onExpand(null);
                  onCode();
                }),
            )}
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={() => onExpand(null)}
            aria-label="Close"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Mounted only while open, so the page does not carry a hidden second
            copy of every chart and table. */}
        {open && (
          <div className="modal-body">
            {broken ? (
              unavailable
            ) : isNumber ? (
              <div className="modal-number">
                <strong>
                  <Figure figure={figure} unit={figureUnit} />
                </strong>
              </div>
            ) : chart ? (
              cloneElement(chart, { height: 560 })
            ) : wide ? (
              cloneElement(children as ReactElement<{ height?: number }>, {
                height: Math.max(320, viewport * 0.94 - 190),
              })
            ) : (
              children
            )}
            {!broken && note}
            {about && <p className="tile-note">{about}</p>}
            {legend && legend.length > 0 && (
              <div className="modal-legend">
                <ChartLegend items={legend} />
              </div>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}
