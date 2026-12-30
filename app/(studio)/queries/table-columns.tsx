'use client';

import { useState } from 'react';
import { GripVertical } from 'lucide-react';

import {
  MAX_BAR_PARTS,
  type Format,
  type Options,
  type TableColumnOptions,
} from '@/lib/viz/config';

import { isNumericType } from '../../viz/table-cells';

import { FormatOptions, type ScopeColumn } from './columns';

/**
 * The columns table: one row per column of a table chart, in the order shown.
 * Drag a row to reorder. Every column is shown until one is unticked.
 */
export function TableColumns({
  options,
  columns,
  percent,
  onChange,
}: {
  options: Options;
  columns: ScopeColumn[];
  /** The column that is always a percentage: a share of a total. */
  percent?: string;
  onChange: (patch: Partial<Options>) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ name: string; after: boolean } | null>(
    null,
  );
  const configured = options.columns;
  const shown = configured?.length
    ? configured
    : columns.map((column) => column.name);
  const ordered = [
    ...shown,
    ...columns
      .map((column) => column.name)
      .filter((name) => !shown.includes(name)),
  ];
  const storeColumns = (next: string[]) => {
    const original = columns.map((column) => column.name);
    onChange({
      columns:
        next.length === original.length &&
        next.every((name, index) => name === original[index])
          ? undefined
          : next,
    });
  };
  const toggle = (name: string, on: boolean) => {
    storeColumns(
      ordered.filter((entry) => (entry === name ? on : shown.includes(entry))),
    );
  };
  const move = (name: string, to: number) => {
    const next = ordered.filter((entry) => entry !== name);
    next.splice(Math.max(0, Math.min(to, next.length)), 0, name);
    storeColumns(next.filter((entry) => shown.includes(entry)));
  };
  const setRecord = (
    key: 'labels' | 'formats',
    name: string,
    value: string,
  ) => {
    const next: Record<string, string> = { ...options[key] };
    if (value) next[name] = value;
    else delete next[name];
    onChange({ [key]: Object.keys(next).length ? next : undefined });
  };
  const setDisplay = (name: string, patch: Partial<TableColumnOptions>) => {
    const current = { ...options.tableColumns?.[name], ...patch };
    for (const key of Object.keys(current) as Array<keyof TableColumnOptions>) {
      if (current[key] === undefined || current[key] === false)
        delete current[key];
    }
    const next = { ...options.tableColumns };
    if (Object.keys(current).length) next[name] = current;
    else delete next[name];
    onChange({ tableColumns: Object.keys(next).length ? next : undefined });
  };
  if (!columns.length)
    return (
      <p className="studio-muted opt-empty">
        The columns show here once the chart has data to draw.
      </p>
    );
  return (
    <div className="opt-series opt-columns">
      <div className="opt-series-scroll">
        <table>
          <thead>
            <tr>
              <th aria-label="Order" />
              <th>Column</th>
              <th>Header</th>
              <th>Display</th>
              <th>Align</th>
              <th>Width</th>
              <th className="opt-tick">Sign colour</th>
              <th className="opt-tick">Bar</th>
              <th>Link</th>
              <th className="opt-tick">Shown</th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((name, index) => {
              const column = columns.find((entry) => entry.name === name);
              if (!column) return null;
              const display = options.tableColumns?.[column.name];
              const displayType = display?.text
                ? `text${display.monospace ? '-mono' : ''}${display.condensed ? '-short' : ''}`
                : column.name === percent
                  ? ''
                  : (options.formats?.[column.name] ?? '');
              const visible = shown.includes(column.name);
              const others = columns.filter(
                (entry) =>
                  entry.name !== column.name && isNumericType(entry.type),
              );
              // In the order picked, without those the data no longer has.
              const parts = (display?.parts ?? []).filter((part) =>
                others.some((entry) => entry.name === part),
              );
              return (
                <tr
                  key={column.name}
                  className={
                    [
                      dragging === name ? 'dragging' : '',
                      visible ? '' : 'off',
                      drop?.name === name
                        ? drop.after
                          ? 'drop-after'
                          : 'drop-before'
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                  onDragOver={(event) => {
                    if (!dragging || dragging === name) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    setDrop({
                      name,
                      after: event.clientY >= rect.top + rect.height / 2,
                    });
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const dragged = event.dataTransfer.getData('text/plain');
                    if (dragged && dragged !== column.name) {
                      const target =
                        index + (drop?.name === name && drop.after ? 1 : 0);
                      move(
                        dragged,
                        target - (ordered.indexOf(dragged) < target ? 1 : 0),
                      );
                    }
                    setDragging(null);
                    setDrop(null);
                  }}
                >
                  <td>
                    <button
                      type="button"
                      className="drag-handle"
                      draggable
                      aria-label={`Move ${column.name}; arrow keys move it`}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', column.name);
                        setDragging(column.name);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setDrop(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowUp' && index > 0) {
                          event.preventDefault();
                          move(column.name, index - 1);
                        } else if (
                          event.key === 'ArrowDown' &&
                          index < ordered.length - 1
                        ) {
                          event.preventDefault();
                          move(column.name, index + 1);
                        }
                      }}
                    >
                      <GripVertical size={14} aria-hidden="true" />
                    </button>
                  </td>
                  <td>
                    <code title={column.type}>{column.name}</code>
                  </td>
                  <td>
                    <input
                      aria-label={`Header for ${column.name}`}
                      placeholder={column.name}
                      value={options.labels?.[column.name] ?? ''}
                      onChange={(event) =>
                        setRecord('labels', column.name, event.target.value)
                      }
                    />
                  </td>
                  <td>
                    <select
                      aria-label={`Format for ${column.name}`}
                      value={displayType}
                      onChange={(event) => {
                        const value = event.target.value;
                        const text = value.startsWith('text');
                        const formats = { ...options.formats };
                        if (text || !value) delete formats[column.name];
                        else formats[column.name] = value as Format;
                        const tableColumns = { ...options.tableColumns };
                        const next = {
                          ...display,
                          text: text || undefined,
                          monospace: value.includes('-mono') || undefined,
                          condensed: value.includes('-short') || undefined,
                        };
                        if (
                          Object.values(next).some(
                            (entry) => entry !== undefined,
                          )
                        )
                          tableColumns[column.name] = next;
                        else delete tableColumns[column.name];
                        onChange({
                          formats: Object.keys(formats).length
                            ? formats
                            : undefined,
                          tableColumns: Object.keys(tableColumns).length
                            ? tableColumns
                            : undefined,
                        });
                      }}
                    >
                      <option value="">
                        {column.name === percent ? 'percentage' : 'default'}
                      </option>
                      <option value="text">text</option>
                      <option value="text-mono">text · monospace</option>
                      <option value="text-short">text · condensed</option>
                      <option value="text-mono-short">
                        text · monospace, condensed
                      </option>
                      {column.name !== percent && (
                        <FormatOptions
                          type={column.type}
                          value={options.formats?.[column.name]}
                        />
                      )}
                    </select>
                  </td>
                  <td className="opt-align">
                    <select
                      aria-label={`Alignment for ${column.name}`}
                      value={options.tableColumns?.[column.name]?.align ?? ''}
                      onChange={(event) =>
                        setDisplay(column.name, {
                          align: (event.target.value || undefined) as
                            | TableColumnOptions['align']
                            | undefined,
                        })
                      }
                    >
                      <option value="">automatic</option>
                      <option value="left">left</option>
                      <option value="center">center</option>
                      <option value="right">right</option>
                    </select>
                  </td>
                  <td className="opt-width">
                    <input
                      type="number"
                      min={40}
                      max={1000}
                      aria-label={`Width for ${column.name}`}
                      placeholder="auto"
                      value={options.tableColumns?.[column.name]?.width ?? ''}
                      onChange={(event) =>
                        setDisplay(column.name, {
                          width: event.target.value
                            ? Number(event.target.value)
                            : undefined,
                        })
                      }
                    />
                  </td>
                  {(['signColor', 'bar'] as const).map((key) => (
                    <td key={key} className="opt-tick">
                      {isNumericType(column.type) && (
                        <input
                          type="checkbox"
                          checked={!display?.text && Boolean(display?.[key])}
                          disabled={display?.text}
                          aria-label={`${key === 'bar' ? 'Bar' : 'Sign colour'} for ${column.name}`}
                          onChange={(event) =>
                            setDisplay(column.name, {
                              [key]: event.target.checked,
                              ...(key === 'bar' && !event.target.checked
                                ? { parts: undefined }
                                : {}),
                            })
                          }
                        />
                      )}
                      {key === 'bar' &&
                        display?.bar &&
                        !display.text &&
                        isNumericType(column.type) &&
                        others.length > 0 && (
                          <details className="opt-parts">
                            <summary
                              aria-label={`Bar parts for ${column.name}: ${parts.length || 'none'}`}
                            >
                              {parts.length ? `${parts.length} parts` : 'split'}
                            </summary>
                            <fieldset>
                              <legend className="sr-only">
                                Parts of the bar for {column.name}, at most{' '}
                                {MAX_BAR_PARTS}
                              </legend>
                              {others.map((other) => (
                                <label key={other.name}>
                                  <input
                                    type="checkbox"
                                    checked={parts.includes(other.name)}
                                    disabled={
                                      parts.length >= MAX_BAR_PARTS &&
                                      !parts.includes(other.name)
                                    }
                                    onChange={(event) => {
                                      const next = event.target.checked
                                        ? [...parts, other.name]
                                        : parts.filter(
                                            (part) => part !== other.name,
                                          );
                                      setDisplay(column.name, {
                                        parts: next.length ? next : undefined,
                                      });
                                    }}
                                  />
                                  {options.labels?.[other.name] ?? other.name}
                                </label>
                              ))}
                            </fieldset>
                          </details>
                        )}
                    </td>
                  ))}
                  <td className="opt-link">
                    <input
                      aria-label={`Link URL for ${column.name}`}
                      placeholder="none"
                      value={display?.link ?? ''}
                      maxLength={2048}
                      onChange={(event) =>
                        setDisplay(column.name, {
                          link: event.target.value || undefined,
                        })
                      }
                    />
                  </td>
                  <td className="opt-tick">
                    <input
                      type="checkbox"
                      checked={visible}
                      aria-label={`Show ${column.name}`}
                      onChange={(event) =>
                        toggle(column.name, event.target.checked)
                      }
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="opt-columns-hint">
        A width is in pixels. A link is a dashboard path or an http(s) address,
        where <code>{'{{column}}'}</code> stands for the row’s value, as in{' '}
        <code>{'/dashboards/details?id={{id}}'}</code>.
      </p>
    </div>
  );
}
