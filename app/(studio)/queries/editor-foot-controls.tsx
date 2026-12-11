'use client';

import { Settings2, Wand2 } from 'lucide-react';

import type { Network } from '../api';
import type { Draft } from './workbench-draft';

/** Which data source a run reads: one of them, or all. */
export function NetworkSwitch({
  runnable,
  network,
  onNetwork,
}: {
  runnable: Network[];
  network: string;
  onNetwork: (network: string) => void;
}) {
  return (
    <fieldset className="network-switch">
      <legend className="sr-only">Data source</legend>
      {runnable.length > 1 && (
        <button
          type="button"
          aria-pressed={network === 'all'}
          className={network === 'all' ? 'active' : ''}
          onClick={() => onNetwork('all')}
        >
          All
        </button>
      )}
      {runnable.map((entry) => (
        <button
          key={entry.id}
          type="button"
          aria-pressed={network === entry.id}
          className={
            network === entry.id || (runnable.length === 1 && network === 'all')
              ? 'active'
              : ''
          }
          onClick={() => onNetwork(entry.id)}
        >
          {entry.label}
        </button>
      ))}
    </fieldset>
  );
}

/** The parameter values a run is given, and the way to declare more. */
export function ParamChips({
  parameters,
  values,
  onValue,
  readOnly,
  missing,
  paramsOpen,
  onParamsOpen,
}: {
  parameters: Draft['parameters'];
  values: Record<string, string>;
  onValue: (name: string, value: string) => void;
  readOnly: boolean;
  missing: string[];
  paramsOpen: boolean;
  onParamsOpen: (open: boolean) => void;
}) {
  return (
    <div className="param-chips">
      {parameters.map((parameter) => (
        <label key={parameter.name} className="chip param">
          <span>{parameter.name}</span>
          <input
            value={values[parameter.name] ?? ''}
            placeholder={
              parameter.default === undefined || parameter.default === null
                ? 'value'
                : String(parameter.default as string)
            }
            aria-label={`Value of ${parameter.name}`}
            onChange={(event) => onValue(parameter.name, event.target.value)}
          />
        </label>
      ))}
      {!readOnly && missing.length > 0 && (
        <button
          type="button"
          className="chip warn"
          onClick={() => onParamsOpen(true)}
        >
          <Wand2 size={13} aria-hidden="true" />
          {missing.map((name) => `{{${name}}}`).join(', ')} undeclared
        </button>
      )}
      {(!readOnly || parameters.length > 0) && (
        <button
          type="button"
          className="chip ghost"
          aria-expanded={paramsOpen}
          title="Parameters: names, types and defaults"
          onClick={() => onParamsOpen(!paramsOpen)}
        >
          <Settings2 size={13} aria-hidden="true" />
          {parameters.length ? 'Parameters' : 'Add a parameter'}
        </button>
      )}
    </div>
  );
}
