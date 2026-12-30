'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';

import {
  type AxisOptions,
  type Format,
  type Options,
  type SeriesStyle,
  type VisualizationType,
} from '@/lib/viz/config';

import type { DrawnSeries } from '../../viz/series';
import { usePalette } from '../../style';
import { FormatOptions, TEMPORAL } from './columns';
import {
  CARTESIAN,
  stackingOf,
  stackingPatch,
  tabsOf,
  type Stacking,
  type Tab,
} from './option-tabs';

/**
 * The panel under a chart, in tabs: what it shows (the data form, passed in),
 * how it is displayed, its axes and its series. A tab a chart type has no use
 * for is left out. Everything but the data form edits `options` only.
 */

type Set = (patch: Partial<Options>) => void;

/** Options that belong together, under one heading. */
function Group({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="opt-group">
      <h4>{title}</h4>
      {children}
    </section>
  );
}

function Row({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="opt-row" title={hint}>
      <span>{label}</span>
      {children}
    </label>
  );
}

function Check({
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <label className="opt-check" title={hint}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

/** Text that only reports when it is left, so typing never rerenders the chart per key. */
function Text({
  value,
  placeholder,
  onCommit,
  type = 'text',
  label,
}: {
  value: string;
  placeholder?: string;
  /** Its name, where no label element holds it. */
  label?: string;
  onCommit: (value: string) => void;
  type?: 'text' | 'number';
}) {
  const [draft, setDraft] = useState(value);
  // A new value from outside (another chart opened, a reset) replaces the draft.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  return (
    <input
      type={type}
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
      }}
    />
  );
}

function FormatSelect({
  value,
  type,
  fallback,
  onChange,
}: {
  value: Format | undefined;
  /** The column's type; numbers when left out. */
  type?: string;
  fallback: string;
  onChange: (value: Format | undefined) => void;
}) {
  return (
    <select
      value={value ?? ''}
      onChange={(event) =>
        onChange((event.target.value || undefined) as Format | undefined)
      }
    >
      <option value="">{fallback}</option>
      <FormatOptions type={type} value={value} />
    </select>
  );
}

const STACKING: Array<{ id: Stacking; label: string; hint: string }> = [
  { id: 'none', label: 'None', hint: 'Series side by side' },
  { id: 'stacked', label: 'Stacked', hint: 'Series on top of each other' },
  {
    id: 'percent',
    label: '100%',
    hint: 'Each point stacked to 100%: shares rather than amounts',
  },
];

/** `stacked` and `normalize` as the one choice they are. */
function StackingField({
  type,
  options,
  set,
}: {
  type: VisualizationType;
  options: Options;
  set: Set;
}) {
  const current = stackingOf(type, options);
  return (
    <div className="opt-row">
      <span>Stacking</span>
      <fieldset className="segmented">
        <legend className="sr-only">Stacking</legend>
        {STACKING.map(({ id, label, hint }) => (
          <button
            key={id}
            type="button"
            aria-pressed={current === id}
            disabled={id === 'stacked' && type === 'line'}
            title={
              id === 'stacked' && type === 'line'
                ? 'Lines are not stacked; use a bar or area chart'
                : hint
            }
            onClick={() => set(stackingPatch(id))}
          >
            {label}
          </button>
        ))}
      </fieldset>
    </div>
  );
}

function LegendPosition({
  options,
  set,
  disabled,
}: {
  options: Options;
  set: Set;
  disabled?: boolean;
}) {
  return (
    <Row label="Position">
      <select
        value={options.legendPosition ?? 'auto'}
        disabled={disabled}
        onChange={(event) =>
          set({
            legendPosition: event.target.value as Options['legendPosition'],
          })
        }
      >
        <option value="auto">Automatic</option>
        <option value="side">Right of the chart</option>
        <option value="below">Below the chart</option>
      </select>
    </Row>
  );
}

function StableColors({ options, set }: { options: Options; set: Set }) {
  return (
    <Check
      label="Keep series colours stable"
      checked={Boolean(options.stableColors)}
      hint="Colour each series by its name, so it keeps its colour across charts and as others come and go."
      onChange={(stableColors) =>
        set({ stableColors: stableColors || undefined })
      }
    />
  );
}

/** What a number is compared with, and which way is good news. */
function CompareGroup({
  options,
  columns,
  set,
}: {
  options: Options;
  /** The columns the chart gives; the comparison may read one. */
  columns: Array<{ name: string }>;
  set: Set;
}) {
  const { compare } = options;
  const names = columns.map((column) => column.name);
  // A saved column the chart no longer gives stays listed, so it can be seen.
  if (compare?.column && !names.includes(compare.column))
    names.push(compare.column);
  return (
    <Group title="Change">
      <Row
        label="Compare with"
        hint="The previous period is as long as the chart's range and ends where it starts."
      >
        <select
          value={
            compare?.with === 'column'
              ? `column:${compare.column}`
              : (compare?.with ?? '')
          }
          onChange={(event) => {
            const picked = event.target.value;
            const better = compare?.better;
            set({
              compare: !picked
                ? undefined
                : picked === 'previous'
                  ? { with: 'previous', better }
                  : {
                      with: 'column',
                      column: picked.slice('column:'.length),
                      label: compare?.label,
                      better,
                    },
            });
          }}
        >
          <option value="">Nothing</option>
          <option value="previous">The previous period</option>
          {names.length > 0 && (
            <optgroup label="A value in a column">
              {names.map((name) => (
                <option key={name} value={`column:${name}`}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </Row>
      {compare?.with === 'column' && (
        <Row label="Reads as “vs”">
          <Text
            value={compare.label ?? ''}
            placeholder="previous value"
            onCommit={(label) =>
              set({ compare: { ...compare, label: label || undefined } })
            }
          />
        </Row>
      )}
      {compare && (
        <Row label="Good news">
          <select
            value={compare.better ?? ''}
            onChange={(event) =>
              set({
                compare: {
                  ...compare,
                  better: (event.target.value || undefined) as
                    | 'up'
                    | 'down'
                    | undefined,
                },
              })
            }
          >
            <option value="">Neither, no colour</option>
            <option value="up">When it goes up</option>
            <option value="down">When it goes down</option>
          </select>
        </Row>
      )}
    </Group>
  );
}

/** How the chart as a whole is displayed. */
function DisplayPanel({
  type,
  options,
  series,
  output,
  set,
}: {
  type: VisualizationType;
  options: Options;
  series: DrawnSeries[];
  output: Array<{ name: string }>;
  set: Set;
}) {
  if (type === 'number')
    return (
      <>
        <Group title="Figure">
          <Row label="Unit">
            <Text
              value={options.unit ?? ''}
              placeholder="None"
              onCommit={(unit) => set({ unit: unit || undefined })}
            />
          </Row>
          <Row label="Text under it">
            <Text
              value={options.caption ?? ''}
              placeholder="None"
              onCommit={(caption) => set({ caption: caption || undefined })}
            />
          </Row>
        </Group>
        <CompareGroup options={options} columns={output} set={set} />
      </>
    );
  if (type === 'table')
    return (
      <Group title="Table">
        <Row label="Rows per page">
          <input
            type="number"
            min={5}
            max={500}
            value={options.pageSize ?? 10}
            onChange={(event) => set({ pageSize: Number(event.target.value) })}
          />
        </Row>
      </Group>
    );
  if (type === 'share')
    return (
      <Group title="Colours">
        <StableColors options={options} set={set} />
      </Group>
    );
  if (type === 'pie')
    return (
      <>
        <Group title="Slices">
          <Check
            label="Draw as a ring"
            checked={Boolean(options.donut)}
            hint="A donut, with the total in its middle."
            onChange={(donut) => set({ donut: donut || undefined })}
          />
          <Check
            label="Label slices with their share"
            checked={Boolean(options.dataLabels)}
            onChange={(dataLabels) =>
              set({ dataLabels: dataLabels || undefined })
            }
          />
        </Group>
        <Group title="Legend and colours">
          <LegendPosition options={options} set={set} />
          <StableColors options={options} set={set} />
        </Group>
      </>
    );
  const legend =
    options.legend ?? series.filter((entry) => !entry.hidden).length > 1;
  return (
    <>
      <Group title="Drawing">
        <StackingField type={type} options={options} set={set} />
        <Check
          label="Show values on the chart"
          checked={Boolean(options.dataLabels)}
          onChange={(dataLabels) =>
            set({ dataLabels: dataLabels || undefined })
          }
        />
        {(type !== 'bar' || series.some((entry) => entry.mark !== 'bar')) && (
          <Check
            label="Draw lines as steps"
            checked={Boolean(options.step)}
            onChange={(step) => set({ step: step || undefined })}
          />
        )}
      </Group>
      <Group title="Totals">
        <Check
          label="Add cumulative total"
          checked={Boolean(options.cumulative) && !options.normalize}
          disabled={Boolean(options.normalize)}
          hint="A line on the right axis adding up the values from the first point shown, so it starts again with the time range. Style it under Series."
          onChange={(cumulative) =>
            set({ cumulative: cumulative || undefined })
          }
        />
        <Check
          label="Show total in tooltip"
          checked={Boolean(options.tooltipTotal)}
          onChange={(tooltipTotal) =>
            set({ tooltipTotal: tooltipTotal || undefined })
          }
        />
      </Group>
      <Group title="Legend and colours">
        <Check
          label="Show legend"
          checked={legend}
          onChange={(next) => set({ legend: next })}
        />
        <LegendPosition options={options} set={set} disabled={!legend} />
        <StableColors options={options} set={set} />
      </Group>
    </>
  );
}

function axisPatch(
  axis: AxisOptions | undefined,
  patch: Partial<AxisOptions>,
): AxisOptions | undefined {
  const next: AxisOptions = { ...axis, ...patch };
  for (const key of Object.keys(next) as Array<keyof AxisOptions>) {
    if (next[key] === undefined || next[key] === '' || next[key] === false)
      delete next[key];
  }
  // `zero` is on unless turned off: store only the off.
  if (patch.zero === true) delete next.zero;
  if (patch.zero === false) next.zero = false;
  return Object.keys(next).length ? next : undefined;
}

const number = (text: string) =>
  text.trim() === '' || !Number.isFinite(Number(text))
    ? undefined
    : Number(text);

/** The category axis. */
function XAxisGroup({
  x,
  options,
  set,
}: {
  x: { name: string; type: string } | undefined;
  options: Options;
  set: Set;
}) {
  const axis = options.xAxis;
  const patch = (value: Partial<AxisOptions>) =>
    set({ xAxis: axisPatch(axis, value) });
  return (
    <Group title="X axis">
      <Row label="Title">
        <Text
          value={axis?.title ?? ''}
          placeholder="None"
          onCommit={(title) => patch({ title: title || undefined })}
        />
      </Row>
      {x && TEMPORAL.includes(x.type) && (
        <Row label="Time format">
          <FormatSelect
            type={x.type}
            value={options.formats?.[x.name]}
            fallback="Automatic"
            onChange={(format) => {
              const formats = { ...options.formats };
              if (format) formats[x.name] = format;
              else delete formats[x.name];
              set({
                formats: Object.keys(formats).length ? formats : undefined,
              });
            }}
          />
        </Row>
      )}
      <Check
        label="Space points to scale"
        checked={Boolean(axis?.linear)}
        hint="Numbers, dates and times sit at their value instead of evenly spaced, so a gap in the data shows as one."
        onChange={(linear) => patch({ linear })}
      />
      <Check
        label="Reverse order"
        checked={Boolean(axis?.reverse)}
        onChange={(reverse) => patch({ reverse })}
      />
      <Check
        label="Range selector"
        checked={Boolean(axis?.brush)}
        hint="A slider under the chart to zoom into part of the range."
        onChange={(brush) => patch({ brush })}
      />
    </Group>
  );
}

/** A values axis: the left one, or the right one some series are set to. */
function YAxisGroup({
  side,
  options,
  set,
}: {
  side: 'left' | 'right';
  options: Options;
  set: Set;
}) {
  const key = side === 'left' ? 'yAxis' : 'rightAxis';
  const axis = options[key];
  const patch = (value: Partial<AxisOptions>) =>
    set({ [key]: axisPatch(axis, value) });
  const percent = side === 'left' && Boolean(options.normalize);
  return (
    <Group title={side === 'left' ? 'Left axis' : 'Right axis'}>
      <Row label="Title">
        <Text
          value={axis?.title ?? ''}
          placeholder="None"
          onCommit={(title) => patch({ title: title || undefined })}
        />
      </Row>
      <div className="opt-row">
        <span>Range</span>
        <div className="opt-range">
          <Text
            type="number"
            label={`Minimum of the ${side} axis`}
            value={axis?.min === undefined ? '' : String(axis.min)}
            placeholder="Auto"
            onCommit={(text) => patch({ min: number(text) })}
          />
          <span>to</span>
          <Text
            type="number"
            label={`Maximum of the ${side} axis`}
            value={axis?.max === undefined ? '' : String(axis.max)}
            placeholder="Auto"
            onCommit={(text) => patch({ max: number(text) })}
          />
        </div>
      </div>
      <Row label="Number format">
        <FormatSelect
          value={axis?.format}
          fallback={percent ? 'Percent' : 'Same as the values'}
          onChange={(format) => patch({ format })}
        />
      </Row>
      <Check
        label="Start at zero"
        checked={axis?.zero !== false && !axis?.log}
        disabled={percent || Boolean(axis?.log)}
        onChange={(zero) => patch({ zero })}
      />
      <Check
        label="Logarithmic scale"
        checked={Boolean(axis?.log)}
        disabled={percent}
        onChange={(log) => patch({ log })}
      />
      {side === 'right' && (
        <Check
          label="Align zero with the left axis"
          hint="Each axis keeps its own scale. Not while either axis is logarithmic or has a fixed minimum or maximum."
          checked={Boolean(options.alignZero)}
          onChange={(alignZero) => set({ alignZero: alignZero || undefined })}
        />
      )}
    </Group>
  );
}

/** Below the swatch, or above it when the room under it is shorter than this. */
const COLOR_POP_ROOM = 260;

/**
 * A series' colour: the palette's swatches, any colour, or back to the
 * default. The picker is a popover, drawn over the whole page: the table it
 * belongs to scrolls, and would cut it off on the last rows.
 */
function ColorPick({
  entry,
  onChange,
}: {
  entry: DrawnSeries;
  onChange: (color: string | undefined) => void;
}) {
  const palette = usePalette();
  const id = useId();
  const swatch = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // It is placed once, so it closes rather than drift from its swatch.
  useEffect(() => {
    if (!open) return;
    const close = () => pop.current?.hidePopover();
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  const place = () => {
    const at = swatch.current?.getBoundingClientRect();
    const box = pop.current;
    if (!at || !box) return;
    const above = window.innerHeight - at.bottom < COLOR_POP_ROOM;
    box.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - 228))}px`;
    box.style.top = above ? 'auto' : `${at.bottom + 6}px`;
    box.style.bottom = above ? `${window.innerHeight - at.top + 6}px` : 'auto';
  };
  const hex = /^#[0-9a-f]{6}$/i.test(entry.color) ? entry.color : '#888888';
  return (
    <>
      <button
        ref={swatch}
        type="button"
        className="color-swatch"
        style={{ background: entry.color }}
        aria-label={`Colour of ${entry.label}`}
        title={entry.picked ? entry.color : 'Default colour'}
        popoverTarget={id}
      />
      <div
        ref={pop}
        id={id}
        popover="auto"
        className="color-pop"
        onBeforeToggle={(event) => {
          if (event.newState === 'open') place();
        }}
        onToggle={(event) => setOpen(event.newState === 'open')}
      >
        <div className="color-grid">
          {palette.categorical.map((color) => (
            <button
              key={color}
              type="button"
              style={{ background: color }}
              aria-label={color}
              aria-pressed={entry.picked && entry.color === color}
              onClick={() => {
                onChange(color);
                pop.current?.hidePopover();
              }}
            />
          ))}
        </div>
        <label className="color-custom">
          <input
            type="color"
            value={hex}
            onChange={(event) => onChange(event.target.value)}
          />
          <span>Other colour</span>
          <code>{entry.picked ? entry.color : 'default'}</code>
        </label>
        {entry.picked && (
          <button
            type="button"
            className="studio-link"
            onClick={() => {
              onChange(undefined);
              pop.current?.hidePopover();
            }}
          >
            Back to the default
          </button>
        )}
      </div>
    </>
  );
}

/**
 * The series table: one row per series as the chart draws it, in order. Drag
 * a row to reorder; names, colours, marks and axes are saved by series key,
 * so they follow a series however the data changes.
 */
function SeriesTable({
  type,
  series,
  options,
  set,
}: {
  type: VisualizationType;
  series: DrawnSeries[];
  options: Options;
  set: Set;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const cartesian = CARTESIAN.includes(type);
  const style = (key: string, patch: Partial<SeriesStyle>) => {
    const next: SeriesStyle = { ...options.series?.[key], ...patch };
    for (const name of Object.keys(next) as Array<keyof SeriesStyle>) {
      if (next[name] === undefined || next[name] === false) delete next[name];
    }
    const all = { ...options.series };
    if (Object.keys(next).length) all[key] = next;
    else delete all[key];
    set({ series: Object.keys(all).length ? all : undefined });
  };
  const move = (key: string, to: number) => {
    const keys = series.map((entry) => entry.key).filter((k) => k !== key);
    keys.splice(Math.max(0, Math.min(to, keys.length)), 0, key);
    set({ order: keys });
  };
  const picked = series.some((entry) => entry.picked);
  // Only a line can be dashed.
  const dashable = (entry: DrawnSeries) => entry.mark === 'line';
  if (!series.length)
    return (
      <p className="studio-muted opt-empty">
        The series show here once the chart has data to draw.
      </p>
    );
  return (
    <div className="opt-series">
      {(picked || options.order?.length) && (
        <div className="opt-series-tools">
          {options.order?.length ? (
            <button
              type="button"
              className="studio-link"
              onClick={() => set({ order: undefined })}
            >
              Restore order
            </button>
          ) : null}
          {picked && (
            <button
              type="button"
              className="studio-link"
              onClick={() => {
                const all: Record<string, SeriesStyle> = {};
                for (const [key, value] of Object.entries(
                  options.series ?? {},
                )) {
                  const { color: _color, ...rest } = value;
                  if (Object.keys(rest).length) all[key] = rest;
                }
                set({ series: Object.keys(all).length ? all : undefined });
              }}
            >
              Restore colours
            </button>
          )}
        </div>
      )}
      {/* A long split (every relay, say) scrolls rather than stretching the page. */}
      <div className="opt-series-scroll">
        <table>
          <thead>
            <tr>
              <th aria-label="Order" />
              <th aria-label="Colour" />
              <th>Name</th>
              {cartesian && <th>Draw as</th>}
              {cartesian && <th>Axis</th>}
              {cartesian && <th className="opt-tick">Dashed</th>}
              <th className="opt-tick">Shown</th>
            </tr>
          </thead>
          <tbody>
            {series.map((entry, at) => (
              <tr
                key={entry.key}
                className={dragging === entry.key ? 'dragging' : undefined}
                onDragOver={(event) => {
                  if (dragging) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragging && dragging !== entry.key) move(dragging, at);
                  setDragging(null);
                }}
              >
                <td>
                  <button
                    type="button"
                    className="drag-handle"
                    draggable
                    aria-label={`Move ${entry.label}; arrow keys move it up or down`}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      setDragging(entry.key);
                    }}
                    onDragEnd={() => setDragging(null)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowUp' && at > 0) {
                        event.preventDefault();
                        move(entry.key, at - 1);
                      } else if (
                        event.key === 'ArrowDown' &&
                        at < series.length - 1
                      ) {
                        event.preventDefault();
                        move(entry.key, at + 1);
                      }
                    }}
                  >
                    <GripVertical size={14} aria-hidden="true" />
                  </button>
                </td>
                <td>
                  <ColorPick
                    entry={entry}
                    onChange={(color) => style(entry.key, { color })}
                  />
                </td>
                <td>
                  <Text
                    label={`Name of ${entry.label}`}
                    value={options.series?.[entry.key]?.label ?? ''}
                    placeholder={entry.label}
                    onCommit={(label) =>
                      style(entry.key, { label: label.trim() || undefined })
                    }
                  />
                </td>
                {cartesian && (
                  <td>
                    <select
                      value={options.series?.[entry.key]?.mark ?? ''}
                      aria-label={`How ${entry.label} is drawn`}
                      onChange={(event) =>
                        style(entry.key, {
                          mark: (event.target.value || undefined) as
                            | SeriesStyle['mark']
                            | undefined,
                        })
                      }
                    >
                      <option value="">Default</option>
                      <option value="bar">Column</option>
                      <option value="line">Line</option>
                      <option value="area">Area</option>
                    </select>
                  </td>
                )}
                {cartesian && (
                  <td>
                    <select
                      value={entry.axis}
                      aria-label={`Axis of ${entry.label}`}
                      onChange={(event) =>
                        style(entry.key, {
                          axis:
                            event.target.value === 'right'
                              ? 'right'
                              : entry.cumulative
                                ? 'left'
                                : undefined,
                        })
                      }
                    >
                      <option value="left">Left</option>
                      <option value="right">Right</option>
                    </select>
                  </td>
                )}
                {cartesian && (
                  <td className="opt-tick">
                    <input
                      type="checkbox"
                      checked={Boolean(options.series?.[entry.key]?.dashed)}
                      disabled={!dashable(entry)}
                      title={
                        dashable(entry)
                          ? undefined
                          : 'Only a line can be dashed'
                      }
                      aria-label={`Draw ${entry.label} dashed`}
                      onChange={(event) =>
                        style(entry.key, {
                          dashed: event.target.checked || undefined,
                        })
                      }
                    />
                  </td>
                )}
                <td className="opt-tick">
                  <input
                    type="checkbox"
                    checked={!entry.hidden}
                    aria-label={`Show ${entry.label}`}
                    onChange={(event) =>
                      style(entry.key, { hidden: !event.target.checked })
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const TAB_LABELS: Record<Tab, string> = {
  data: 'Data',
  columns: 'Columns',
  display: 'Display',
  axes: 'Axes',
  series: 'Series',
};

/** The panel under the chart. `data` is the form saying what the chart shows. */
export function OptionTabs({
  type,
  options,
  series,
  set,
  data,
  columns,
  editor,
  output,
  x,
}: {
  type: VisualizationType;
  options: Options;
  series: DrawnSeries[];
  set: Set;
  data: React.ReactNode;
  /** A table's columns; without them the tab is left out. */
  columns?: React.ReactNode;
  /** The choice of editor for the data, beside the tabs while it is open. */
  editor: React.ReactNode;
  /** The columns the chart's steps or SQL leave. */
  output: Array<{ name: string }>;
  /** The column across, when the chart has one. */
  x: { name: string; type: string } | undefined;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Tab>('data');
  const tabs = tabsOf(type).filter((name) => name !== 'columns' || columns);
  // Another chart type may not have the tab: the choice is kept for when one does.
  const tab = tabs.includes(picked) ? picked : 'data';
  const go = (to: number) => {
    const at = (to + tabs.length) % tabs.length;
    setPicked(tabs[at]);
    list.current?.querySelectorAll('button')[at]?.focus();
  };
  return (
    <section className="opt-panel" aria-label="Chart settings">
      <div className="opt-bar">
        <div
          ref={list}
          className="result-tabs opt-tabs"
          role="tablist"
          aria-label="Chart settings"
        >
          {tabs.map((name, at) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`${id}-${name}`}
              aria-selected={tab === name}
              aria-controls={`${id}-panel-${name}`}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => setPicked(name)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight') go(at + 1);
                else if (event.key === 'ArrowLeft') go(at - 1);
                else return;
                event.preventDefault();
              }}
            >
              {TAB_LABELS[name]}
              {name === 'series' && series.length > 0 && (
                <small>{series.length}</small>
              )}
            </button>
          ))}
        </div>
        {tab === 'data' && editor}
      </div>
      {tabs.map((name) => (
        <div
          key={name}
          role="tabpanel"
          id={`${id}-panel-${name}`}
          aria-labelledby={`${id}-${name}`}
          className={`opt-body opt-${name}`}
          hidden={tab !== name}
        >
          {/* The data form stays in place: it holds what is open in it. */}
          {name === 'data' ? (
            data
          ) : tab !== name ? null : name === 'columns' ? (
            columns
          ) : name === 'display' ? (
            <DisplayPanel
              type={type}
              options={options}
              series={series}
              output={output}
              set={set}
            />
          ) : name === 'axes' ? (
            <>
              <XAxisGroup x={x} options={options} set={set} />
              <YAxisGroup side="left" options={options} set={set} />
              {series.some((entry) => entry.axis === 'right') && (
                <YAxisGroup side="right" options={options} set={set} />
              )}
            </>
          ) : (
            <SeriesTable
              type={type}
              series={series}
              options={options}
              set={set}
            />
          )}
        </div>
      ))}
    </section>
  );
}
