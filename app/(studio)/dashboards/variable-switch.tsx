'use client';

import { useState } from 'react';

import {
  MIN_DAY,
  isRealDay,
  isTimeRangeOptions,
  splitAbsoluteRange,
  unlistedWindow,
  utcDay,
} from '@/lib/viz/range';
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
  /** Offers a custom date range, on a time range variable; the editor preview leaves it off. */
  allowCustom?: boolean;
}) {
  // Anything that is not a real day reads as empty, so a mistyped link shows
  // empty fields (and the server's error) instead of breaking the calendar.
  const written = splitAbsoluteRange(value);
  const custom = written && {
    from: isRealDay(written.from) ? written.from : '',
    to: isRealDay(written.to) ? written.to : '',
  };
  // A window from the address that no option offers, such as `2d`.
  const unlisted = unlistedWindow(variable, value);
  const [open, setOpen] = useState(false);
  const [today] = useState(() => utcDay(new Date()));
  const customOk =
    allowCustom &&
    variable.type === 'range' &&
    isTimeRangeOptions(variable.options);
  const span = { from: custom?.from || today, to: custom?.to || today };
  const editing =
    customOk &&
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
      {unlisted && (
        <button
          type="button"
          aria-pressed={!editing}
          className={editing ? '' : 'active'}
          onClick={() => setOpen(false)}
        >
          {unlisted}
        </button>
      )}
      {customOk && (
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
            min={MIN_DAY}
            max={custom?.to || today}
            span={span}
            onChange={(day) => onChange(`${day}..${custom?.to ?? ''}`)}
          />
          <span className="date-range-sep" aria-hidden="true">
            –
          </span>
          <DateField
            label="End date (UTC), empty for today"
            value={custom?.to ?? ''}
            today={today}
            min={custom?.from || MIN_DAY}
            max={today}
            span={span}
            emptyLabel="Today"
            clearable
            todayIsEmpty
            onChange={(day) => {
              // Until a start day exists there is nothing to end.
              if (custom?.from) onChange(`${custom.from}..${day}`);
            }}
          />
        </span>
      )}
    </fieldset>
  );
}
