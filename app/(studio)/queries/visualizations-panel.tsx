'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ChartArea,
  ChartColumn,
  ChartLine,
  ChartBarDecreasing,
  ChartPie,
  Grid3x3,
  Waypoints,
  Hash,
  Rows3,
  Save,
  Sparkles,
  Table2,
  Trash2,
  type LucideIcon,
} from 'lucide-react';

import {
  VISUALIZATION_TYPES,
  finalizeConfig,
  variablesOf,
  type Encoding,
  type Format,
  type Options,
  type VisualizationConfig,
  type VisualizationType,
} from '@/lib/viz/config';
import { sqlRanges } from '@/lib/viz/placeholders';
import type { Step } from '@/lib/viz/transform';

import { seriesOf } from '../../viz/series';
import type { Comparison } from '@/lib/viz/comparison';
import { VisualizationBody } from '../../viz/visualization';
import { usePalette } from '../../style';
import { api, ApiError, type ChartHost, type DashboardVariable } from '../api';
import { VariableSwitch } from '../dashboards/variable-switch';
import { ResultsTable } from '../results-table';
import { AdvancedForm } from './advanced-form';
import { BuilderForm, Section, topValues } from './chart-builder';
import { OptionTabs } from './chart-options';
import { adaptBuilder, templates, type Template } from './chart-templates';
import { FormatOptions, type ScopeColumn } from './columns';
import {
  followSentence,
  groupedColumns,
  splitColumnPatch,
} from './grouped-columns';
import { TableColumns } from './table-columns';
import {
  NUMERIC,
  START_SQL,
  advancedOf,
  configOf,
  draftOf,
  guessEncoding,
  openStored,
  scopesOf,
  type Draft,
  type Mode,
  type Saved,
} from './visualization-config';
import { HelpTip } from '../help-tip';

/**
 * The charts built on one query's stored result, and the editor for them.
 *
 * Three ways to describe a chart, from simplest: the builder (a sentence:
 * show this, over that, for these rows), steps (the pipeline the builder
 * compiles to), and SQL over the stored result. The form sits on the left
 * and the chart on the right, redrawn a moment after each change — always
 * from the stored result, never from the data source, so trying things costs nothing.
 */

export type { Saved };

type PreviewData = {
  columns: ScopeColumn[];
  rows: unknown[][];
  truncated: boolean;
  pending: boolean;
  comparison?: Comparison;
};

const TYPE_LABELS: Record<VisualizationType, string> = {
  number: 'Number',
  line: 'Line',
  area: 'Area',
  bar: 'Bar',
  share: 'Share',
  pie: 'Pie',
  heatmap: 'Heatmap',
  sankey: 'Sankey',
  cohort: 'Cohort grid',
  table: 'Table',
};

export const TYPE_ICONS: Record<VisualizationType, LucideIcon> = {
  number: Hash,
  line: ChartLine,
  area: ChartArea,
  bar: ChartColumn,
  share: ChartBarDecreasing,
  pie: ChartPie,
  heatmap: Grid3x3,
  sankey: Waypoints,
  cohort: Rows3,
  table: Table2,
};

const MODE_LABELS: Record<Mode, string> = {
  builder: 'Simple',
  sql: 'Advanced',
};

/**
 * Windows offered when no dashboard defines the variable: days for a time
 * column, blocks for a number column. A dashboard's own definition wins.
 */
const TIME_WINDOWS = ['24h', '7d', '30d', '31d', '90d', 'all'];
const BLOCK_WINDOWS = ['all', '10000', '100000', '500000', '2000000'];

function draftFromTemplate(template: Template): Draft {
  return {
    id: null,
    title: template.title,
    type: template.type,
    mode: 'builder',
    builder: template.builder,
    steps: [],
    sql: START_SQL,
    encoding: {},
    options: template.options ?? {},
  };
}

/** For each variable a filter compares a column with: that column. */
function filteredBy(steps: Step[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const step of steps) {
    if (step.op === 'filter' && step.value && 'var' in step.value)
      out.set(step.value.var, step.column);
  }
  return out;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="studio-field compact">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Pick({
  value,
  columns,
  onChange,
  allowNone = true,
}: {
  value: string | undefined;
  columns: ScopeColumn[];
  onChange: (value: string | undefined) => void;
  allowNone?: boolean;
}) {
  return (
    <select
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value || undefined)}
    >
      {allowNone && <option value="">—</option>}
      {value && !columns.some((column) => column.name === value) && (
        <option value={value}>{value} (missing)</option>
      )}
      {columns.map((column) => (
        <option key={column.name} value={column.name}>
          {column.name}
        </option>
      ))}
    </select>
  );
}

function EncodingFields({
  draft,
  columns,
  onChange,
}: {
  draft: Draft;
  columns: ScopeColumn[];
  onChange: (encoding: Encoding, options: Options) => void;
}) {
  const { encoding, options, type } = draft;
  const set = (patch: Partial<Encoding>) =>
    onChange({ ...encoding, ...patch }, options);
  const setOption = (patch: Partial<Options>) =>
    onChange(encoding, { ...options, ...patch });
  const y = encoding.y ?? [];
  return (
    <Section title={type === 'table' ? 'Table' : 'Columns to plot'}>
      <div className="encoding">
        {(type === 'line' ||
          type === 'area' ||
          type === 'bar' ||
          type === 'share' ||
          type === 'pie') && (
          <Field
            label={type === 'share' || type === 'pie' ? 'Label' : 'X axis'}
          >
            <Pick
              value={encoding.x}
              columns={columns}
              onChange={(x) => set({ x })}
            />
          </Field>
        )}
        {type === 'sankey' && (
          <>
            <Field label="From">
              <Pick
                value={encoding.x}
                columns={columns}
                onChange={(x) => set({ x })}
              />
            </Field>
            <Field label="To">
              <Pick
                value={encoding.row}
                columns={columns}
                onChange={(row) => set({ row })}
              />
            </Field>
            <Field label="From group">
              <Pick
                value={encoding.fromGroup}
                columns={columns}
                onChange={(fromGroup) => set({ fromGroup })}
              />
            </Field>
            <Field label="To group">
              <Pick
                value={encoding.toGroup}
                columns={columns}
                onChange={(toGroup) => set({ toGroup })}
              />
            </Field>
            <Field label="Value">
              <Pick
                value={encoding.value}
                columns={columns}
                onChange={(value) => set({ value })}
              />
            </Field>
          </>
        )}
        {(type === 'heatmap' || type === 'cohort') && (
          <>
            <Field label={type === 'cohort' ? 'Cohort (rows)' : 'Rows'}>
              <Pick
                value={encoding.row}
                columns={columns}
                onChange={(row) => set({ row })}
              />
            </Field>
            <Field label={type === 'cohort' ? 'Offset (columns)' : 'Columns'}>
              <Pick
                value={encoding.x}
                columns={columns}
                onChange={(x) => set({ x })}
              />
            </Field>
            <Field label={type === 'cohort' ? 'Share (0–1)' : 'Value'}>
              <Pick
                value={encoding.value}
                columns={columns}
                onChange={(value) => set({ value })}
              />
            </Field>
          </>
        )}
        {(type === 'line' || type === 'area' || type === 'bar') && (
          <>
            {[...y, ''].map((name, at) =>
              at < 6 && (at === 0 || !encoding.series) ? (
                <Field
                  key={at}
                  label={
                    at === 0 ? 'Y axis' : name ? `Y ${at + 1}` : 'Add another Y'
                  }
                >
                  <Pick
                    value={name || undefined}
                    columns={columns}
                    onChange={(value) => {
                      const next = [...y];
                      if (value) next[at] = value;
                      else next.splice(at, 1);
                      set({ y: next.filter(Boolean) });
                    }}
                  />
                </Field>
              ) : null,
            )}
            <Field label="Split by">
              <Pick
                value={encoding.series}
                columns={columns}
                onChange={(series) => set({ series })}
              />
            </Field>
          </>
        )}
        {(type === 'number' || type === 'share' || type === 'pie') && (
          <Field label="Value">
            <Pick
              value={y[0]}
              columns={columns}
              onChange={(value) => set({ y: value ? [value] : [] })}
            />
          </Field>
        )}
        {type === 'number' && (
          <Field label="Note column">
            <Pick
              value={encoding.note}
              columns={columns}
              onChange={(note) => set({ note })}
            />
          </Field>
        )}
        <Field label="Format">
          <select
            value={options.format ?? ''}
            onChange={(event) =>
              setOption({
                format: (event.target.value || undefined) as Format | undefined,
              })
            }
          >
            <option value="">automatic</option>
            <FormatOptions
              type={
                type === 'number'
                  ? columns.find((column) => column.name === y[0])?.type
                  : undefined
              }
              value={options.format}
            />
          </select>
        </Field>
        {(type === 'line' || type === 'area' || type === 'bar') &&
          encoding.series && (
            <label
              className="studio-check"
              title="Otherwise the largest series comes first"
            >
              <input
                type="checkbox"
                checked={options.seriesOrder === 'rows'}
                onChange={(event) =>
                  setOption({
                    seriesOrder: event.target.checked ? 'rows' : undefined,
                  })
                }
              />
              series in row order
            </label>
          )}
      </div>
    </Section>
  );
}

function TemplatePicker({
  columns,
  pending,
  onPick,
  onCancel,
}: {
  columns: ScopeColumn[];
  pending: string | null;
  onPick: (template: Template) => void;
  onCancel?: () => void;
}) {
  const list = templates(columns);
  return (
    <section className="template-picker" aria-label="Start a chart">
      <header>
        <h3>
          <Sparkles size={15} aria-hidden="true" /> Start from
        </h3>
        <p className="studio-muted">
          Each one is built from this query&rsquo;s own columns; adjust it
          afterwards.
        </p>
      </header>
      {pending && <p className="studio-warning">{pending}</p>}
      <div className="template-grid">
        {list.map((template) => {
          const Icon = TYPE_ICONS[template.type];
          return (
            <button
              key={template.id}
              type="button"
              className="template-card"
              disabled={!columns.length}
              onClick={() => onPick(template)}
            >
              <Icon size={18} aria-hidden="true" />
              <strong>{template.title}</strong>
              <span>{template.description}</span>
            </button>
          );
        })}
      </div>
      {onCancel && (
        <button type="button" className="studio-button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </section>
  );
}

export function VisualizationsPanel({
  slug,
  editor,
  network,
  chart,
  initial = null,
  hosts,
  onSaved,
  onDeleted,
}: {
  slug: string;
  editor: boolean;
  network: string;
  /** The chart to open, or null to start a new one from a template. */
  chart: Saved | null;
  /** A new chart's starting point, instead of choosing a template. */
  initial?: Template | null;
  /** The dashboards showing this query's charts, whose variables it borrows. */
  hosts: ChartHost[];
  onSaved: (chart: Saved) => void;
  onDeleted: (id: string) => void;
}) {
  // Each chart is its own tab, mounted afresh: the draft starts from it.
  const [draft, setDraft] = useState<Draft | null>(() =>
    chart ? draftOf(chart) : initial ? draftFromTemplate(initial) : null,
  );
  const choosing = !draft;
  const [base, setBase] = useState<ScopeColumn[]>([]);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [vars, setVars] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [previewError, setPreviewError] = useState<ApiError | null>(null);
  const [showData, setShowData] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [switching, setSwitching] = useState<Mode | null>(null);
  const [dirty, setDirty] = useState(!chart && initial !== null);
  const palette = usePalette();

  // The stored result's own columns: the starting point every chart sees.
  useEffect(() => {
    if (!editor) return;
    let live = true;
    api<PreviewData>('/api/v1/visualizations/preview', {
      method: 'POST',
      body: {
        query: slug,
        config: { steps: [{ op: 'limit', n: 1 }] },
        network,
      },
    })
      .then((data) => {
        if (!live) return;
        setBase(data.columns);
        setDraft((current) => current && openStored(current, data.columns));
        setBaseError(
          data.pending
            ? 'Nothing is stored for this query yet. Run and store it first.'
            : null,
        );
      })
      .catch((error: ApiError) => live && setBaseError(error.message));
    return () => {
      live = false;
    };
  }, [editor, slug, network]);

  // The config as it will be saved and run: a builder compiled for its type.
  const compiled = useMemo((): {
    config: VisualizationConfig | null;
    error: string | null;
  } => {
    if (!draft) return { config: null, error: null };
    try {
      return {
        config: finalizeConfig(draft.type, configOf(draft)),
        error: null,
      };
    } catch (error) {
      return { config: null, error: (error as Error).message };
    }
  }, [draft]);
  const config = compiled.config;

  // The columns the simple form's steps leave; SQL tells its own by running.
  const { scopes, errors } = useMemo(
    () =>
      scopesOf(base, draft?.mode === 'builder' ? (config?.steps ?? []) : []),
    [base, draft?.mode, config?.steps],
  );
  const output =
    draft?.mode === 'sql'
      ? (preview?.columns ?? base)
      : (scopes.at(-1) ?? base);
  // Column checks need the stored columns, which only editors load; a
  // reader is looking at a saved chart the server checks for itself.
  const buildError =
    compiled.error ??
    (draft?.mode === 'builder' && base.length
      ? errors.values().next().value
      : null) ??
    null;

  // A filter on a dashboard variable matches nothing while the variable is
  // unset, so the preview fills it with the column's most common value —
  // shown as the field's placeholder — until one is typed.
  const activeSteps = config?.steps ?? [];
  const filterKey = JSON.stringify(
    [...filteredBy(activeSteps)].filter(([, column]) =>
      base.some((entry) => entry.name === column && entry.type === 'text'),
    ),
  );
  const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});
  useEffect(() => {
    if (!editor) return;
    let live = true;
    const pairs = JSON.parse(filterKey) as Array<[string, string]>;
    void Promise.all(
      pairs.map(async ([name, column]) => [
        name,
        await topValues(slug, network, column),
      ]),
    ).then((entries) => live && setSuggestions(Object.fromEntries(entries)));
    return () => {
      live = false;
    };
  }, [editor, filterKey, slug, network]);
  // A window variable counts days for a time column and blocks for a number
  // column, so the preview offers whichever the chart's range step reads.
  const rangeUnits = ((): Record<string, 'time' | 'blocks'> => {
    const units: Record<string, 'time' | 'blocks'> = {};
    for (const step of activeSteps) {
      if (step.op !== 'bucket' && step.op !== 'range') continue;
      const column = base.find((entry) => entry.name === step.column);
      const unit = column && NUMERIC.includes(column.type) ? 'blocks' : 'time';
      // An auto bin sizes itself to the window, so it reads the same variable,
      // in blocks when it bins a number column.
      if (step.op === 'bucket' && step.unit === 'auto')
        units[step.var ?? 'range'] ??= unit;
      if (step.op === 'range' && step.window === undefined)
        units[step.var ?? 'range'] = unit;
    }
    for (const name of sqlRanges(config?.sql ?? '')) units[name] = 'time';
    return units;
  })();
  const names = config ? [...variablesOf(config)] : [];
  // Each window the chart reads is offered as a dashboard offers it: from the
  // variable that a dashboard showing this chart defines (one showing this very
  // chart first), else from the kind of column it limits.
  const definitions = ((): Record<string, DashboardVariable> => {
    const ordered = [...hosts].sort(
      (a, b) =>
        Number(chart ? b.chartIds.includes(chart.id) : 0) -
        Number(chart ? a.chartIds.includes(chart.id) : 0),
    );
    const found: Record<string, DashboardVariable> = {};
    for (const name of names) {
      const defined = ordered
        .flatMap((host) => host.variables)
        .find(
          (entry) =>
            entry.name === name &&
            (entry.type === 'range' || entry.type === 'select') &&
            entry.options?.length,
        );
      const unit = rangeUnits[name] ?? (name === 'range' ? 'time' : undefined);
      if (defined) found[name] = defined;
      else if (unit)
        found[name] = {
          name,
          label: name,
          type: 'range',
          options: unit === 'blocks' ? BLOCK_WINDOWS : TIME_WINDOWS,
          default: unit === 'blocks' ? 'all' : '30d',
        };
    }
    return found;
  })();
  const definitionsKey = JSON.stringify(definitions);
  const previewVars = useMemo(() => {
    const out: Record<string, string> = { ...vars };
    for (const [name, list] of Object.entries(suggestions)) {
      if (!out[name] && list[0]) out[name] = list[0];
    }
    // A value its definition does not offer (`30d` over blocks, a window the
    // dashboard dropped) would only fail the step: take the default instead.
    for (const [name, entry] of Object.entries(
      JSON.parse(definitionsKey) as Record<string, DashboardVariable>,
    )) {
      const options = entry.options ?? [];
      if (!options.includes(out[name] ?? '')) {
        out[name] =
          entry.default && options.includes(entry.default)
            ? entry.default
            : (options[0] ?? 'all');
      }
    }
    return out;
  }, [vars, suggestions, definitionsKey]);

  useEffect(() => {
    if (!config || buildError) return;
    let live = true;
    // Editors preview the draft as it stands; anyone else is looking at a
    // saved chart, which the public data route serves.
    const published = !editor && draft?.id;
    const search = new URLSearchParams({ network });
    for (const [name, value] of Object.entries(previewVars)) {
      if (value) search.set(`v.${name}`, value);
    }
    const timer = setTimeout(() => {
      (published
        ? api<PreviewData>(
            `/api/v1/visualizations/${draft.id}/data?${search.toString()}`,
          )
        : api<PreviewData>('/api/v1/visualizations/preview', {
            method: 'POST',
            body: {
              query: slug,
              type: draft?.type,
              config,
              network,
              vars: previewVars,
            },
          })
      )
        .then((data) => {
          if (!live) return;
          setPreview(data);
          setPreviewError(null);
        })
        .catch((error: ApiError) => {
          if (!live) return;
          setPreviewError(error);
        });
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [
    config,
    buildError,
    slug,
    network,
    previewVars,
    editor,
    draft?.id,
    draft?.type,
  ]);

  const update = (patch: Partial<Draft>) => {
    setDirty(true);
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const open = (next: Draft | null) => {
    setDraft(next);
    setPreview(null);
    setPreviewError(null);
    setConfirmDelete(false);
    setSwitching(null);
    setSaveError(null);
    setDirty(false);
  };

  const changeType = (type: VisualizationType) => {
    if (!draft) return;
    // A new chart still named after the template it started from takes the
    // name of the type it becomes, so a line is not left titled "Share as a
    // donut".
    const list = templates(base);
    const renamed =
      !draft.id && list.some((entry) => entry.title === draft.title)
        ? {
            title:
              list.find((entry) => entry.type === type && entry.id !== 'blank')
                ?.title ?? `${TYPE_LABELS[type]} chart`,
          }
        : {};
    if (draft.mode === 'builder') {
      update({
        type,
        ...renamed,
        builder: adaptBuilder(type, draft.builder, base),
      });
    } else {
      update({
        type,
        ...renamed,
        encoding:
          Object.keys(draft.encoding).length && draft.type !== 'table'
            ? draft.encoding
            : guessEncoding(type, output),
      });
    }
  };

  // What the simple form's chart is as SQL, when asked to switch to it.
  const written = useMemo(() => {
    if (switching !== 'sql' || !config || !base.length) return null;
    try {
      return { ...advancedOf(config, base), problem: null };
    } catch (error) {
      return { problem: (error as Error).message };
    }
  }, [switching, config, base]);

  const changeMode = (mode: Mode) => {
    if (!draft || mode === draft.mode) return;
    if (mode === 'sql') {
      // One way: the SQL draws what the form drew, axes included.
      const carried = config && written && written.problem === null;
      update({
        mode,
        stored: undefined,
        steps: carried ? written.steps : [],
        sql: carried ? written.sql : START_SQL,
        ...(carried
          ? { encoding: config.encoding, options: config.options }
          : {}),
      });
    } else {
      const start = templates(base).find((entry) => entry.type === draft.type);
      update({
        mode,
        stored: undefined,
        steps: [],
        builder: adaptBuilder(
          draft.type,
          start?.builder ?? { measures: [{ fn: 'count', as: 'count' }] },
          base,
        ),
      });
    }
    setSwitching(null);
  };

  const save = async () => {
    if (!draft || !config) return;
    setSaving(true);
    setSaveError(null);
    try {
      const payload = { title: draft.title, type: draft.type, config };
      const { visualization } = draft.id
        ? await api<{ visualization: Saved }>(
            `/api/v1/visualizations/${draft.id}`,
            { method: 'PATCH', body: payload },
          )
        : await api<{ visualization: Saved }>(
            `/api/v1/queries/${slug}/visualizations`,
            { method: 'POST', body: payload },
          );
      setDraft(openStored(draftOf(visualization), base));
      setDirty(false);
      onSaved(visualization);
    } catch (error) {
      setSaveError((error as ApiError).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!draft?.id) return;
    try {
      await api(`/api/v1/visualizations/${draft.id}`, { method: 'DELETE' });
      onDeleted(draft.id);
    } catch (error) {
      setSaveError((error as ApiError).message);
    }
  };

  const shown = config ?? (draft ? configOf(draft) : null);
  const series = useMemo(
    () =>
      draft && shown && preview && !preview.pending
        ? seriesOf(
            draft.type,
            shown.encoding,
            shown.options,
            preview.columns,
            preview.rows,
            palette,
          )
        : [],
    [draft, shown, preview, palette],
  );
  const optionsWith = (options: Options, patch: Partial<Options>): Options => {
    const next = { ...options, ...patch };
    for (const key of Object.keys(next) as Array<keyof Options>) {
      if (next[key] === undefined) delete next[key];
    }
    return next;
  };
  const setOptions = (patch: Partial<Options>) => {
    if (draft) update({ options: optionsWith(draft.options, patch) });
  };
  // A grouped table's columns are its groups and measures, in that order; the
  // steps leave others behind, such as the total a share is of.
  const grouped =
    draft?.type === 'table' && draft.mode === 'builder'
      ? groupedColumns(draft.builder)
      : null;
  const setGroupedColumns = (patch: Partial<Options>) => {
    if (!draft) return;
    const { builder, options } = splitColumnPatch(draft.builder, patch);
    update({ builder, options: optionsWith(draft.options, options) });
  };

  return (
    <div className="viz-panel">
      {choosing && editor && (
        <TemplatePicker
          columns={base}
          pending={baseError}
          onPick={(template) => {
            open(draftFromTemplate(template));
            setDirty(true);
          }}
        />
      )}

      {draft && (
        <section className="viz-editor">
          <header className="viz-editor-head">
            <input
              className="title-input small"
              aria-label="Chart title"
              value={draft.title}
              disabled={!editor}
              onChange={(event) => update({ title: event.target.value })}
            />
            {editor && (
              <div className="viz-editor-actions">
                {dirty && <span className="studio-muted">Unsaved</span>}
                {draft.id &&
                  (confirmDelete ? (
                    <>
                      <button
                        type="button"
                        className="studio-button danger"
                        onClick={() => void remove()}
                      >
                        Delete chart
                      </button>
                      <button
                        type="button"
                        className="studio-button"
                        onClick={() => setConfirmDelete(false)}
                      >
                        Keep
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="studio-icon-button"
                      aria-label="Delete chart"
                      title="Delete chart"
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  ))}
                <button
                  type="button"
                  className="studio-button primary"
                  disabled={saving || !config}
                  onClick={() => void save()}
                >
                  <Save size={13} aria-hidden="true" />{' '}
                  {saving
                    ? 'Saving…'
                    : draft.id
                      ? 'Save chart'
                      : 'Create chart'}
                </button>
              </div>
            )}
          </header>
          {saveError && <p className="studio-error">{saveError}</p>}
          {baseError && <p className="studio-warning">{baseError}</p>}

          {editor && (
            <div className="viz-editor-bar">
              <fieldset className="chart-types">
                <legend className="sr-only">Chart type</legend>
                {VISUALIZATION_TYPES.filter(
                  (type) => type !== 'cohort' || draft.mode !== 'builder',
                ).map((type) => {
                  const Icon = TYPE_ICONS[type];
                  return (
                    <button
                      key={type}
                      type="button"
                      aria-pressed={draft.type === type}
                      title={TYPE_LABELS[type]}
                      onClick={() => changeType(type)}
                    >
                      <Icon size={15} aria-hidden="true" />
                      <span>{TYPE_LABELS[type]}</span>
                    </button>
                  );
                })}
              </fieldset>
            </div>
          )}
          <div className={`viz-editor-body ${editor ? '' : 'reader'}`}>
            <div className="viz-stage">
              {names.length > 0 && (
                <div className="viz-vars">
                  {names.map((name) => (
                    <label key={name} className="studio-field compact">
                      <span>
                        {definitions[name]?.label ?? name}
                        {rangeUnits[name] === 'blocks' ? ' (blocks)' : ''}
                      </span>
                      {definitions[name] ? (
                        <VariableSwitch
                          variable={definitions[name]}
                          value={previewVars[name]}
                          onChange={(value) =>
                            setVars({ ...vars, [name]: value })
                          }
                        />
                      ) : (
                        <>
                          <input
                            value={vars[name] ?? ''}
                            placeholder={previewVars[name] ?? 'unset'}
                            list={
                              suggestions[name]?.length
                                ? `preview-${name}`
                                : undefined
                            }
                            onChange={(event) =>
                              setVars({ ...vars, [name]: event.target.value })
                            }
                          />
                          {suggestions[name]?.length ? (
                            <datalist id={`preview-${name}`}>
                              {suggestions[name].map((value) => (
                                <option key={value} value={value}>
                                  {value}
                                </option>
                              ))}
                            </datalist>
                          ) : null}
                        </>
                      )}
                    </label>
                  ))}
                </div>
              )}
              <div className="viz-preview">
                {buildError ? (
                  <p className="studio-warning">
                    Not drawable yet: {buildError}
                  </p>
                ) : previewError ? (
                  <p className="studio-error">{previewError.message}</p>
                ) : preview && shown ? (
                  preview.pending ? (
                    <p className="studio-muted">
                      Nothing stored yet for this query.
                    </p>
                  ) : (
                    <VisualizationBody
                      type={draft.type}
                      encoding={shown.encoding}
                      options={shown.options}
                      columns={preview.columns}
                      rows={preview.rows}
                      comparison={preview.comparison}
                      height={360}
                    />
                  )
                ) : (
                  <p className="studio-muted">Drawing…</p>
                )}
              </div>
              {preview && !preview.pending && !previewError && !buildError && (
                <div className="viz-preview-foot">
                  <span className="studio-muted">
                    {preview.rows.length.toLocaleString()} row
                    {preview.rows.length === 1 ? '' : 's'}
                    {preview.truncated && ' (cut off at 50,000)'}
                  </span>
                  <button
                    type="button"
                    className="studio-link"
                    aria-expanded={showData}
                    onClick={() => setShowData(!showData)}
                  >
                    {showData ? 'Hide the data' : 'Show the data'}
                  </button>
                </div>
              )}
              {showData && preview && !preview.pending && !buildError && (
                <ResultsTable
                  columns={preview.columns as never}
                  rows={preview.rows}
                  name={draft.title}
                />
              )}
            </div>
            {editor && (
              <OptionTabs
                type={draft.type}
                options={draft.options}
                series={series}
                set={setOptions}
                output={preview?.columns ?? []}
                x={preview?.columns.find(
                  (column) => column.name === shown?.encoding.x,
                )}
                columns={
                  grouped ? (
                    <TableColumns
                      options={(config ?? draft).options}
                      columns={grouped.flatMap(
                        (name) =>
                          output.find((column) => column.name === name) ?? [],
                      )}
                      percent={
                        draft.builder.share && (draft.builder.share.as ?? 'share')
                      }
                      onChange={setGroupedColumns}
                    />
                  ) : draft.type === 'table' ? (
                    <TableColumns
                      options={draft.options}
                      columns={output}
                      onChange={setOptions}
                    />
                  ) : undefined
                }
                editor={
                  <div className="opt-mode">
                    <span aria-hidden="true">Editor</span>
                    <fieldset className="segmented">
                      <legend className="sr-only">Editor</legend>
                      {(['builder', 'sql'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={draft.mode === mode}
                          onClick={() => setSwitching(mode)}
                        >
                          {MODE_LABELS[mode]}
                        </button>
                      ))}
                    </fieldset>
                    <HelpTip topic="charts" />
                  </div>
                }
                data={
                  <>
                    {switching && switching !== draft.mode && (
                      <output className="viz-switch">
                        {switching === 'builder'
                          ? 'This starts the chart over in the simple form.'
                          : written?.problem
                            ? `This starts the chart over from the stored rows: no SQL draws the same thing (${written.problem}).`
                            : 'This writes the chart as SQL for you to change. The simple form cannot read SQL back.'}
                        <button
                          type="button"
                          className="studio-button primary"
                          onClick={() => changeMode(switching)}
                        >
                          Switch to {MODE_LABELS[switching].toLowerCase()}
                        </button>
                        <button
                          type="button"
                          className="studio-button"
                          onClick={() => setSwitching(null)}
                        >
                          Cancel
                        </button>
                      </output>
                    )}
                    {draft.mode === 'builder' && (
                      <BuilderForm
                        type={draft.type}
                        builder={draft.builder}
                        columns={base}
                        output={output}
                        slug={slug}
                        network={network}
                        onChange={(builder) =>
                          update({
                            builder,
                            ...(draft.type === 'table'
                              ? {
                                  options: followSentence(
                                    draft.options,
                                    draft.builder,
                                    builder,
                                  ),
                                }
                              : {}),
                          })
                        }
                      />
                    )}
                    {draft.mode === 'sql' && (
                      <>
                        <AdvancedForm
                          draft={draft}
                          columns={base}
                          variables={[
                            ...names,
                            ...hosts.flatMap((host) =>
                              host.variables.map((entry) => entry.name),
                            ),
                          ]}
                          slug={slug}
                          network={network}
                          onChange={update}
                          onSave={() => void save()}
                        >
                          <EncodingFields
                            draft={draft}
                            columns={output}
                            onChange={(encoding, options) =>
                              update({ encoding, options })
                            }
                          />
                        </AdvancedForm>
                      </>
                    )}
                  </>
                }
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
}
