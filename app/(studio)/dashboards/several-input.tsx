'use client';

import { X } from 'lucide-react';
import { useId, useState } from 'react';

import { joinValues, splitValues } from '@/lib/viz/variable-value';
import type { DashboardVariable } from '../api';

export type Choice = { value: string; label?: string };

/**
 * A text variable that takes several values: each chosen one as a chip, and a
 * field that adds another. Pasting a list, with commas or one per line, adds
 * them all.
 */
export function SeveralInput({
  variable,
  value,
  choices,
  short,
  onChange,
}: {
  variable: DashboardVariable;
  value: string | undefined;
  choices: Choice[];
  /** How a long value is written on its chip. */
  short: (value: string) => string;
  onChange: (value: string | undefined) => void;
}) {
  const listId = useId();
  const [typed, setTyped] = useState('');
  const chosen = splitValues(value);
  const add = (text: string) => {
    setTyped('');
    if (text.trim()) onChange(joinValues(splitValues(`${value ?? ''},${text}`)));
  };
  return (
    <fieldset className="var-several">
      <legend className={variable.showLabel === false ? 'sr-only' : undefined}>
        {variable.label}
      </legend>
      {chosen.map((entry) => {
        const named = choices.find((choice) => choice.value === entry)?.label;
        return (
          <span key={entry} className="var-chip" title={entry}>
            {named ? <span>{named}</span> : <code>{short(entry)}</code>}
            <button
              type="button"
              aria-label={`Remove ${named ?? entry} from ${variable.label}`}
              onClick={() =>
                onChange(joinValues(chosen.filter((other) => other !== entry)))
              }
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        );
      })}
      <span className="var-input">
        <input
          className="studio-input mono"
          aria-label={`Add to ${variable.label}`}
          placeholder={chosen.length ? 'add…' : 'any'}
          list={choices.length ? listId : undefined}
          autoCapitalize={variable.lowercase ? 'none' : undefined}
          value={typed}
          onChange={(event) => {
            const text = variable.lowercase
              ? event.target.value.toLowerCase()
              : event.target.value;
            const native = event.nativeEvent;
            const fromList =
              !(native instanceof InputEvent) ||
              native.inputType === 'insertReplacementText';
            // Picking a suggestion fills the whole value at once.
            if (fromList && choices.some((choice) => choice.value === text))
              add(text);
            else setTyped(text);
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData('text');
            if (!/[,\n]/.test(text.trim())) return;
            event.preventDefault();
            add(text.replace(/\s*\n\s*/g, ','));
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') add(typed);
            else if (event.key === 'Backspace' && !typed && chosen.length)
              onChange(joinValues(chosen.slice(0, -1)));
          }}
          onBlur={() => add(typed)}
        />
        <datalist id={listId}>
          {choices
            .filter((choice) => !chosen.includes(choice.value))
            .map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label
                  ? `${choice.label} (${short(choice.value)})`
                  : choice.value}
              </option>
            ))}
        </datalist>
      </span>
      {chosen.length > 1 && (
        <button
          type="button"
          className="var-clear"
          onClick={() => onChange(undefined)}
        >
          Clear
        </button>
      )}
    </fieldset>
  );
}

/** A `select` variable that takes several: every choice is its own switch. */
export function SeveralSwitch({
  variable,
  value,
  onChange,
}: {
  variable: DashboardVariable;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const chosen = splitValues(value);
  return (
    <fieldset className="network-switch" title="Choose any number of these">
      <legend className={variable.showLabel === false ? 'sr-only' : undefined}>
        {variable.label}
      </legend>
      {(variable.options ?? []).map((option) => {
        const on = chosen.includes(option);
        return (
          <button
            key={option}
            type="button"
            aria-pressed={on}
            className={on ? 'active' : ''}
            onClick={() =>
              onChange(
                joinValues(
                  // In the order they are offered, so the same choice always
                  // makes the same address.
                  (variable.options ?? []).filter((other) =>
                    other === option ? !on : chosen.includes(other),
                  ),
                ),
              )
            }
          >
            {variable.labels?.[option] ?? option}
          </button>
        );
      })}
    </fieldset>
  );
}
