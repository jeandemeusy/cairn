'use client';

import { FORMATS, TIME_FORMATS, type Format } from '@/lib/viz/config';

/** The columns a chart form offers to choose from, and the fields that do. */

export type ScopeColumn = { name: string; type: string };

export const NUMERIC = ['integer', 'bigint', 'float', 'numeric'];
export const TEMPORAL = ['date', 'timestamp', 'timestamptz'];

export function ColumnSelect({
  value,
  scope,
  onChange,
  label,
  filter,
  allowNone,
}: {
  value: string | undefined;
  scope: ScopeColumn[];
  onChange: (value: string) => void;
  label: string;
  filter?: (column: ScopeColumn) => boolean;
  allowNone?: boolean;
}) {
  const options = scope.filter(filter ?? (() => true));
  const known = !value || options.some((column) => column.name === value);
  return (
    <select
      className="studio-input"
      aria-label={label}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
    >
      {(allowNone || !value) && (
        <option value="">{allowNone ? '—' : 'choose…'}</option>
      )}
      {!known && <option value={value}>{value} (missing)</option>}
      {options.map((column) => (
        <option key={column.name} value={column.name}>
          {column.name} · {column.type}
        </option>
      ))}
    </select>
  );
}

export function ColumnList({
  value,
  scope,
  onChange,
  label,
}: {
  value: string[];
  scope: ScopeColumn[];
  onChange: (value: string[]) => void;
  label: string;
}) {
  return (
    <span className="chip-list" aria-label={label}>
      {value.map((name, at) => (
        <span className="chip" key={`${name}-${at}`}>
          {name}
          <button
            type="button"
            aria-label={`Remove ${name}`}
            onClick={() => onChange(value.filter((_, index) => index !== at))}
          >
            ×
          </button>
        </span>
      ))}
      <select
        className="studio-input chip-add"
        aria-label={`Add to ${label}`}
        value=""
        onChange={(event) =>
          event.target.value && onChange([...value, event.target.value])
        }
      >
        <option value="">+ column</option>
        {scope
          .filter((column) => !value.includes(column.name))
          .map((column) => (
            <option key={column.name} value={column.name}>
              {column.name}
            </option>
          ))}
      </select>
    </span>
  );
}

const FORMAT_LABELS: Record<Format, string> = {
  number: '1,234',
  compact: '1.2K',
  decimal: '1,234.56',
  percent: '12.3%',
  gigabytes: '1.2 GB',
  token: '÷ 10¹⁸ (token)',
  date: 'Dec 8, 2026',
  datetime: 'Dec 8, 2026, 14:57',
  seconds: 'Dec 8, 2026, 14:57:38',
  time: '14:57',
  month: 'Dec 2026',
  iso: '2026-12-08 14:57:38',
};

/** The formats a column of this type can take: times for a time, else numbers. */
function formatsOf(type: string | undefined): readonly Format[] {
  if (!TEMPORAL.includes(type ?? '')) return FORMATS;
  return type === 'date' ? ['date', 'month', 'iso'] : TIME_FORMATS;
}

/** The choices of a format field, as examples of what they give. */
export function FormatOptions({
  type,
  value,
}: {
  type: string | undefined;
  /** The format in use, kept in the list even if the type no longer takes it. */
  value?: Format;
}) {
  const formats = formatsOf(type);
  return (
    <>
      {value && !formats.includes(value) && (
        <option value={value}>{FORMAT_LABELS[value]} (not used)</option>
      )}
      {formats.map((format) => (
        <option key={format} value={format}>
          {format === 'iso' && type === 'date'
            ? '2026-12-08'
            : FORMAT_LABELS[format]}
        </option>
      ))}
    </>
  );
}
