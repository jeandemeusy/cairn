'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import {
  WEEKDAYS,
  addDays,
  addMonths,
  clampDay,
  endOrEmpty,
  formatDay,
  formatMonth,
  isDisabled,
  monthBounds,
  monthCells,
  partsOf,
} from '@/lib/viz/calendar';

/** The popover's width, set on it inline, and the room kept beside the viewport. */
const POPOVER_WIDTH = 252;
const POPOVER_GUTTER = 16;

/**
 * A UTC day shown as text that opens a month calendar, in place of the
 * browser's date input. Days are `YYYY-MM-DD`; an empty value reads as
 * `emptyLabel`.
 */
export function DateField({
  label,
  value,
  onChange,
  today,
  min,
  max,
  span,
  emptyLabel,
  clearable = false,
  todayIsEmpty = false,
}: {
  /** The accessible name of the field. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  today: string;
  /** Earliest and latest day that can be picked. */
  min?: string;
  max?: string;
  /** A stretch of days to shade, first and last inclusive. */
  span?: { from: string; to: string };
  /** What an empty value reads as, for instance "Today". */
  emptyLabel?: string;
  /** Offers "Clear", which sets the empty value. */
  clearable?: boolean;
  /** Today and no day are the same: picking today clears, and it reads empty. */
  todayIsEmpty?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value || today);
  const [alignEnd, setAlignEnd] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLTableSectionElement>(null);
  const titleId = useId();

  const shown = todayIsEmpty ? endOrEmpty(value, today) : value;
  const selectedDay = value || (todayIsEmpty ? today : '');
  const { year, month } = partsOf(cursor);
  const cells = useMemo(() => monthCells(year, month), [year, month]);
  const weeks = Array.from({ length: cells.length / 7 }, (_, index) =>
    cells.slice(index * 7, index * 7 + 7),
  );

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  // Keep focus on the day the cursor is on, as the arrow keys move it.
  useEffect(() => {
    if (open && !document.activeElement?.closest('.date-pop-head'))
      grid.current
        ?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
        ?.focus();
  }, [open, cursor]);

  const move = (day: string) => setCursor(clampDay(day, min, max));

  const pick = (day: string) => {
    onChange(todayIsEmpty ? endOrEmpty(day, today) : day);
    close(true);
  };

  return (
    <span className="date-field" ref={anchor}>
      <button
        ref={trigger}
        type="button"
        className={`date-field-trigger${shown ? '' : ' empty'}`}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onKeyDown={(event) => {
          if (open && event.key === 'Escape') {
            event.preventDefault();
            close(true);
          }
        }}
        onClick={() => {
          if (open) return close(false);
          setCursor(clampDay(value || today, min, max));
          const rect = trigger.current?.getBoundingClientRect();
          setAlignEnd(
            Boolean(rect && rect.left + POPOVER_WIDTH + POPOVER_GUTTER > window.innerWidth - 16),
          );
          setOpen(true);
        }}
      >
        {shown ? formatDay(shown) : (emptyLabel ?? 'Pick a day')}
      </button>
      {open && (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys move between the day buttons inside
        <div
          className={`date-pop${alignEnd ? ' align-end' : ''}`}
          style={{ inlineSize: POPOVER_WIDTH }}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a popover under its field, not a modal <dialog>
          role="dialog"
          aria-labelledby={titleId}
          // A click inside never moves focus, so the blur below only sees
          // focus leaving for good (Tab, or a click elsewhere).
          onMouseDown={(event) => event.preventDefault()}
          onBlur={(event) => {
            // Closes only when focus leaves both the field and the popover.
            if (!anchor.current?.contains(event.relatedTarget as Node | null))
              setOpen(false);
          }}
          onKeyDown={(event) => {
            const step: Record<string, () => void> = {
              ArrowLeft: () => move(addDays(cursor, -1)),
              ArrowRight: () => move(addDays(cursor, 1)),
              ArrowUp: () => move(addDays(cursor, -7)),
              ArrowDown: () => move(addDays(cursor, 7)),
              PageUp: () => move(addMonths(cursor, -1)),
              PageDown: () => move(addMonths(cursor, 1)),
              Escape: () => close(true),
            };
            const run = step[event.key];
            if (!run) return;
            event.preventDefault();
            event.stopPropagation();
            run();
          }}
        >
          <div className="date-pop-head">
            <button
              type="button"
              aria-label="Previous month"
              disabled={
                min !== undefined &&
                addMonths(cursor, -1) < monthBounds(min).first
              }
              onClick={() => move(addMonths(cursor, -1))}
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <strong id={titleId} aria-live="polite">
              {formatMonth(cursor)}
            </strong>
            <button
              type="button"
              aria-label="Next month"
              disabled={
                max !== undefined &&
                addMonths(cursor, 1) > monthBounds(max).last
              }
              onClick={() => move(addMonths(cursor, 1))}
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
          <table className="date-grid" aria-labelledby={titleId}>
            <thead>
              <tr>
                {WEEKDAYS.map((name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody ref={grid}>
              {weeks.map((week) => (
                <tr key={week[0].day}>
                  {week.map(({ day, inMonth }, column) => {
                    const disabled = isDisabled(day, min, max);
                    const selected = day === selectedDay;
                    const inSpan =
                      span !== undefined && day >= span.from && day <= span.to;
                    return (
                      <td key={`${day}-${column}`}>
                        <button
                          type="button"
                          aria-pressed={selected}
                          aria-disabled={disabled}
                          aria-label={formatDay(day)}
                          aria-current={day === today ? 'date' : undefined}
                          disabled={disabled}
                          tabIndex={day === cursor ? 0 : -1}
                          className={[
                            selected ? 'active' : '',
                            inSpan && !selected ? 'in-span' : '',
                            inMonth ? '' : 'outside',
                            day === today ? 'today' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onClick={() => pick(day)}
                        >
                          {partsOf(day).date}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="date-pop-foot">
            <button
              type="button"
              disabled={isDisabled(today, min, max)}
              onClick={() => pick(today)}
            >
              Today
            </button>
            {clearable && (
              <button
                type="button"
                disabled={!shown}
                onClick={() => {
                  onChange('');
                  close(true);
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </span>
  );
}
