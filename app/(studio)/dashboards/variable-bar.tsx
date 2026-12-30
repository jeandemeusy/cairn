'use client';

import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { api, type DashboardVariable, type Network } from '../api';
import { SeveralInput, SeveralSwitch } from './several-input';
import { VariableSwitch } from './variable-switch';
import type { FreshnessSummary } from './freshness-summary';

function shortValue(value: string): string {
  return /^0x[0-9a-f]{16,}$/i.test(value)
    ? `${value.slice(0, 6)}…${value.slice(-4)}`
    : value;
}

type Choices = {
  options: Array<{ value: string; label?: string }>;
  truncated: boolean;
  max: number;
};

/** The choices a query-backed variable offers, read from its stored result. */
function useChoices(
  slug: string | undefined,
  variable: DashboardVariable,
  network: string,
): Choices | null {
  const [choices, setChoices] = useState<{
    key: string;
    value: Choices;
  } | null>(null);
  const key = `${slug}|${variable.name}|${network}|${JSON.stringify(variable.source)}`;
  useEffect(() => {
    if (!slug || !variable.source) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      name: variable.name,
      'v.network': network,
    });
    api<Choices>(`/api/v1/dashboards/${slug}/options?${params}`, {
      signal: controller.signal,
    })
      .then((value) => setChoices({ key, value }))
      .catch(() => undefined);
    return () => controller.abort();
  }, [slug, variable.name, variable.source, network, key]);
  return choices?.key === key ? choices.value : null;
}

/** A text variable that suggests values from a query but accepts any typed value. */
function QueryInput({
  slug,
  variable,
  network,
  value,
  onChange,
}: {
  slug: string | undefined;
  variable: DashboardVariable;
  network: string;
  value: string | undefined;
  onChange: (name: string, value: string | undefined) => void;
}) {
  const choices = useChoices(slug, variable, network);
  const listId = `var-options-${variable.name}`;
  if (variable.multiple)
    return (
      <SeveralInput
        variable={variable}
        value={value}
        choices={choices?.options ?? []}
        short={shortValue}
        onChange={(next) => onChange(variable.name, next)}
      />
    );
  const hidden = variable.showLabel === false ? 'sr-only' : undefined;
  const named = choices?.options.find(
    (option) => option.value === value,
  )?.label;
  if (value)
    return (
      <span className="var-chip">
        <span className={hidden}>{variable.label}</span>
        {named && <span>{named}</span>}
        <code title={value}>{shortValue(value)}</code>
        <button
          type="button"
          aria-label={`Clear ${variable.label}`}
          onClick={() => onChange(variable.name, undefined)}
        >
          <X size={12} aria-hidden="true" />
        </button>
      </span>
    );
  return (
    <label className="var-input">
      <span className={hidden}>{variable.label}</span>
      <input
        className="studio-input mono"
        placeholder="any"
        list={listId}
        autoCapitalize={variable.lowercase ? 'none' : undefined}
        title={
          choices?.truncated
            ? `Showing the first ${choices.max} choices; type any other value`
            : 'Choose one or type a value'
        }
        onChange={(event) => {
          if (variable.lowercase)
            event.currentTarget.value = event.currentTarget.value.toLowerCase();
          // Picking a suggestion fills the whole value at once.
          const picked = choices?.options.find(
            (option) => option.value === event.currentTarget.value,
          );
          const native = event.nativeEvent;
          const fromList =
            !(native instanceof InputEvent) ||
            native.inputType === 'insertReplacementText';
          if (picked && fromList) onChange(variable.name, picked.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter')
            onChange(variable.name, event.currentTarget.value || undefined);
        }}
        onBlur={(event) =>
          event.currentTarget.value &&
          onChange(variable.name, event.currentTarget.value)
        }
      />
      <datalist id={listId}>
        {choices?.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label
              ? `${option.label} (${shortValue(option.value)})`
              : option.value}
          </option>
        ))}
      </datalist>
    </label>
  );
}

export function VariableBar({
  slug,
  variables,
  vars,
  networks,
  freshnessSummary,
  onNextFailed,
  freshnessAction,
  actions,
  tabs,
  onChange,
}: {
  slug?: string;
  variables: DashboardVariable[];
  vars: Record<string, string | undefined>;
  networks: Network[];
  freshnessSummary?: FreshnessSummary;
  /** Goes to the next failed tile; "N failed" is its button. */
  onNextFailed: () => void;
  /** Sits after the freshness text: a way to refresh what it describes. */
  freshnessAction?: ReactNode;
  actions?: ReactNode;
  /** The dashboard's tabs, on a line of their own under the filters. */
  tabs?: ReactNode;
  onChange: (name: string, value: string | undefined) => void;
}) {
  const sourceNetwork =
    vars[
      variables.find((variable) => variable.type === 'network')?.name ?? ''
    ] ?? 'all';
  return (
    <div className="dashboard-vars">
      {variables.map((variable) => {
        if (variable.hidden) return null;
        if (variable.type === 'network' && variable.fixed) return null;
        const allowedNetworks =
          variable.type === 'network' && variable.networks
            ? networks.filter((network) =>
                variable.networks!.includes(network.id),
              )
            : networks;
        const raw = vars[variable.name];
        // A single source, or a non-stacking variable, resolves "all" to
        // the source actually being displayed.
        const value =
          variable.type === 'network' &&
          (variable.stack === false || allowedNetworks.length === 1) &&
          (raw === 'all' || !raw)
            ? allowedNetworks[0]?.id
            : raw;
        if (variable.type === 'select' && variable.multiple)
          return (
            <SeveralSwitch
              key={variable.name}
              variable={variable}
              value={value}
              onChange={(next) => onChange(variable.name, next)}
            />
          );
        if (variable.type === 'range' || variable.type === 'select') {
          return (
            <VariableSwitch
              key={variable.name}
              variable={variable}
              showLabel={variable.showLabel !== false}
              allowCustom
              value={value}
              onChange={(option) => onChange(variable.name, option)}
            />
          );
        }
        if (variable.type === 'network') {
          const options = [
            ...(allowedNetworks.length > 1 && variable.stack !== false
              ? [{ value: 'all', label: 'All, stacked' }]
              : []),
            ...allowedNetworks.map((network) => ({
              value: network.id,
              label: network.label,
            })),
          ];
          if (!allowedNetworks.length) return null;
          return (
            <fieldset key={variable.name} className="network-switch">
              <legend
                className={variable.showLabel === false ? 'sr-only' : undefined}
              >
                {variable.label}
              </legend>
              {options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={value === option.value}
                  className={value === option.value ? 'active' : ''}
                  onClick={() => onChange(variable.name, option.value)}
                >
                  {option.label}
                </button>
              ))}
            </fieldset>
          );
        }
        if (variable.type === 'text' && (variable.source || variable.multiple))
          return (
            <QueryInput
              key={variable.name}
              slug={slug}
              variable={variable}
              network={sourceNetwork}
              value={value}
              onChange={onChange}
            />
          );
        return value ? (
          <span key={variable.name} className="var-chip">
            <span
              className={variable.showLabel === false ? 'sr-only' : undefined}
            >
              {variable.label}
            </span>
            <code title={value}>{shortValue(value)}</code>
            <button
              type="button"
              aria-label={`Clear ${variable.label}`}
              onClick={() => onChange(variable.name, undefined)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ) : (
          <label key={variable.name} className="var-input">
            <span
              className={variable.showLabel === false ? 'sr-only' : undefined}
            >
              {variable.label}
            </span>
            <input
              className="studio-input mono"
              placeholder="any"
              autoCapitalize={variable.lowercase ? 'none' : undefined}
              onChange={(event) => {
                if (variable.lowercase)
                  event.currentTarget.value =
                    event.currentTarget.value.toLowerCase();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter')
                  onChange(
                    variable.name,
                    event.currentTarget.value || undefined,
                  );
              }}
              onBlur={(event) =>
                event.currentTarget.value &&
                onChange(variable.name, event.currentTarget.value)
              }
            />
          </label>
        );
      })}
      {actions}
      {freshnessSummary && (
        <span
          className="dashboard-freshness"
          title="Oldest available result across visible dashboard data"
        >
          {freshnessSummary.oldest}
          {freshnessSummary.failed.length > 0 && (
            <>
              {freshnessSummary.oldest && ' · '}
              <button
                type="button"
                className="dashboard-failed"
                title="Go to the next failed tile"
                onClick={onNextFailed}
              >
                {freshnessSummary.failed.length} failed
              </button>
            </>
          )}
          {freshnessSummary.stale > 0 && ` · ${freshnessSummary.stale} stale`}
        </span>
      )}
      {freshnessSummary && freshnessAction}
      {tabs}
    </div>
  );
}
