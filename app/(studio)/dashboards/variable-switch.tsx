'use client';

import { useState } from 'react';

import { splitAbsoluteRange, utcDay } from '@/lib/viz/range';
import type { DashboardVariable } from '../api';
import { DateField } from './date-field';

/**
 * The choices of a `range` or `select` variable, drawn as a row of buttons.
 *
 * It is the same control on a dashboard and in the chart editor's preview, so
 * a window reads and is picked the same way in both: the options, their
 * labels and their default come from one variable definition.
 */
export function VariableSwitch({
  variable,
  value,
  onChange,
  showLabel = false,
  allowCustom = false,
}: {
  variable: Pick<DashboardVariable, 'label' | 'options' | 'labels' | 'type'>;
  value: string | undefined;
  onChange: (value: string) => void;
  showLabel?: boolean;
  /** Offers a custom date range; only for time ranges on a dashboard. */
  allowCustom?: boolean;
}) {
  const custom = splitAbsoluteRange(value);
  const [open, setOpen] = useState(false);
  const [today] = useState(() => utcDay(new Date()));
  const editing =
    allowCustom &&
    variable.type === 'range' &&
    (custom !== null ||
      (open && !(variable.options ?? []).includes(value ?? '')));
  return (
    <fieldset
      className="network-switch"
      title={
        variable.type === 'range'
          ? 'The period the charts on this dashboard cover'
          : undefined
      }
    >
      <legend className={showLabel ? undefined : 'sr-only'}>
        {variable.label}
      </legend>
      {(variable.options ?? []).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          className={value === option ? 'active' : ''}
          onClick={() => {
            setOpen(false);
            onChange(option);
          }}
        >
          {variable.labels?.[option] ?? (option === 'all' ? 'All' : option)}
        </button>
      ))}
      {allowCustom && variable.type === 'range' && (
        <button
          type="button"
          aria-pressed={editing}
          className={editing ? 'active' : ''}
          title="A start and end date, in UTC; leave the end empty for since the start"
          onClick={() => {
            setOpen(true);
            if (!custom) onChange(`${today}..`);
          }}
        >
          Custom
        </button>
      )}
      {editing && (
        <span className="date-range">
          <DateField
            label="Start date (UTC)"
            value={custom?.from ?? ''}
            today={today}
            max={custom?.to || today}
            span={{ from: custom?.from ?? today, to: custom?.to || today }}
            onChange={(day) => onChange(`${day}..${custom?.to ?? ''}`)}
          />
          <span className="date-range-sep" aria-hidden="true">
            –
          </span>
          <DateField
            label="End date (UTC), empty for today"
            value={custom?.to ?? ''}
            today={today}
            min={custom?.from}
            max={today}
            span={{ from: custom?.from ?? today, to: custom?.to || today }}
            emptyLabel="Today"
            clearable
            todayIsEmpty
            onChange={(day) => onChange(`${custom?.from ?? today}..${day}`)}
          />
        </span>
      )}
    </fieldset>
  );
}
