'use client';

import { Check, Copy, Eye, Globe, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, messageOf } from '../api';

type Embed = {
  id: string;
  label: string;
  visualization: string;
  createdAt: string;
  createdBy: string | null;
  expiresAt: string | null;
  expired: boolean;
  revokedAt: string | null;
  lastUsedAt: string | null;
  filters?: Record<string, string>;
};

/** A dashboard filter a link can carry: what it is called, and its value now. */
export type EmbedFilter = { name: string; label: string; value: string };

type Listed = {
  embeds: Embed[];
  frame: { mode: 'any' | 'list' | 'none'; origins: string[] };
};

const EXPIRY = [
  { value: '', label: 'Never' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
];

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** A row of exclusive choices, as one control. */
function Segmented<T extends string>({
  name,
  legend,
  value,
  onChange,
  options,
  disabled = false,
}: {
  name: string;
  legend: string;
  value: T;
  onChange: (next: T) => void;
  options: ReadonlyArray<readonly [T, string]>;
  disabled?: boolean;
}) {
  return (
    <fieldset className="embed-seg" disabled={disabled}>
      <legend className="sr-only">{legend}</legend>
      {options.map(([id, text]) => (
        <label key={id}>
          <input
            type="radio"
            name={name}
            checked={value === id}
            onChange={() => onChange(id)}
          />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * The links that show one chart of this dashboard on another site: made here,
 * shown once, ended here. Making one is an editor's call, like making a
 * dashboard public: whoever holds the link reads the chart, signed in or not.
 */
export function EmbedDialog({
  slug,
  chart,
  filters = [],
  onClose,
}: {
  slug: string;
  chart: { id: string; title: string };
  /** The filters set on the dashboard now, which the link can fix in place. */
  filters?: EmbedFilter[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [listed, setListed] = useState<Listed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [expiry, setExpiry] = useState('');
  const [busy, setBusy] = useState(false);
  // The only time the address is known: the server keeps just a hash of it.
  const [fresh, setFresh] = useState<string | null>(null);
  // How the framed tile looks; it rides in the address, as `?style=` and `?theme=`.
  const [look, setLook] = useState<'neubrutal' | 'editorial'>('neubrutal');
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>('system');
  const [copied, setCopied] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  // Fixed into the link when made, so a chart that needs a filter can be shown.
  const [pin, setPin] = useState(true);
  const freshRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    try {
      setListed(await api<Listed>(`/api/v1/dashboards/${slug}/embeds`));
      setError(null);
    } catch (failure) {
      setError(messageOf(failure, 'Could not load the links.'));
    }
  }, [slug]);

  useEffect(() => {
    dialog.current?.showModal();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads on open
    void load();
  }, [load]);

  useEffect(() => {
    if (fresh) freshRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [fresh]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const made = await api<{ path: string }>(`/api/v1/dashboards/${slug}/embeds`, {
        method: 'POST',
        body: {
          visualization: chart.id,
          label: label.trim(),
          ...(expiry ? { expiresInDays: Number(expiry) } : {}),
          ...(pin && filters.length
            ? { filters: Object.fromEntries(filters.map((entry) => [entry.name, entry.value])) }
            : {}),
        },
      });
      setFresh(`${window.location.origin}${made.path}`);
      setLabel('');
      await load();
    } catch (failure) {
      setError(messageOf(failure, 'Could not make the link.'));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setError(null);
    try {
      await api(`/api/v1/dashboards/${slug}/embeds/${id}`, { method: 'DELETE' });
      await load();
    } catch (failure) {
      setError(messageOf(failure, 'Could not end the link.'));
    }
  };

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied((current) => (current === what ? null : current)), 1500);
    } catch {
      setError('Copying is not allowed here. Select the text and copy it.');
    }
  };

  const mine = (listed?.embeds ?? []).filter((embed) => embed.visualization === chart.id);
  const isEnded = (embed: Embed) => embed.revokedAt !== null || embed.expired;
  const live = mine.filter((embed) => !isEnded(embed));
  const ended = mine.filter(isEnded);
  const frame = listed?.frame;
  // Neubrutal is the default and is always light, so it adds nothing to the address.
  const query = new URLSearchParams();
  if (look === 'editorial') {
    query.set('style', 'editorial');
    if (theme !== 'system') query.set('theme', theme);
  }
  const link = fresh ? (query.size ? `${fresh}?${query}` : fresh) : '';
  const snippet = fresh
    ? `<iframe\n  src="${link}"\n  title="${chart.title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}"\n  width="100%" height="360"\n  style="border:0" loading="lazy"\n></iframe>`
    : '';

  const row = (embed: Embed) => {
    const revoked = embed.revokedAt !== null;
    const state = revoked ? 'Revoked' : embed.expired ? 'Expired' : 'Active';
    return (
      <li key={embed.id} className={state === 'Active' ? undefined : 'is-ended'}>
        <div className="embed-item">
          <div className="embed-item-head">
            <strong>{embed.label || 'No note'}</strong>
            <span className={`embed-state is-${state.toLowerCase()}`}>{state}</span>
          </div>
          <small>
            Made {day(embed.createdAt)}
            {embed.createdBy ? ` by ${embed.createdBy}` : ''}
            {' · '}
            {embed.lastUsedAt ? `opened ${day(embed.lastUsedAt)}` : 'never opened'}
            {embed.expiresAt && state === 'Active' ? ` · ends ${day(embed.expiresAt)}` : ''}
          </small>
          {embed.filters && Object.keys(embed.filters).length > 0 && (
            <small>
              Filters:{' '}
              {Object.entries(embed.filters)
                .map(([name, value]) => `${name} = ${value}`)
                .join(', ')}
            </small>
          )}
        </div>
        {state === 'Active' && (
          <button
            type="button"
            className="studio-button embed-revoke"
            onClick={() => void revoke(embed.id)}
          >
            Revoke
          </button>
        )}
      </li>
    );
  };

  return (
    <dialog
      ref={dialog}
      className="modal embed-dialog"
      aria-label={`Embed ${chart.title}`}
      onClose={onClose}
    >
      <div className="modal-head">
        <div className="embed-title">
          <h2>Embed this chart</h2>
          <p>{chart.title}</p>
        </div>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="modal-body embed-body">
        <ul className={`embed-facts${frame?.mode === 'none' ? ' is-none' : ''}`}>
          <li>
            <Globe size={15} aria-hidden="true" />
            {frame === undefined ? (
              <span>Checking which sites may frame it…</span>
            ) : frame.mode === 'any' ? (
              <span>Can be shown on any site.</span>
            ) : frame.mode === 'none' ? (
              <span>
                Framing is turned off, so a link cannot be shown anywhere. Change{' '}
                <code>CAIRN_EMBED_ORIGINS</code> on the server.
              </span>
            ) : (
              <span>
                Shown only on{' '}
                {frame.origins.map((origin, index) => (
                  <span key={origin}>
                    {index > 0 && ', '}
                    <code>{origin}</code>
                  </span>
                ))}
              </span>
            )}
          </li>
          <li>
            <Eye size={15} aria-hidden="true" />
            <span>
              Anyone with a link sees this chart and every column of its data, signed in or not,
              even on a private dashboard.
            </span>
          </li>
        </ul>

        {error && (
          <p className="studio-error" role="alert">
            {error}
          </p>
        )}

        <form
          className="embed-form"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <h3>New link</h3>
          <div className="embed-row is-top">
            <label className="embed-field">
              <span>Note</span>
              <input
                className="studio-input"
                value={label}
                maxLength={120}
                placeholder="Where it will be shown (only you see this)"
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
            <label className="embed-field">
              <span>Ends</span>
              <select
                className="studio-input"
                value={expiry}
                onChange={(event) => setExpiry(event.target.value)}
              >
                {EXPIRY.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {filters.length > 0 && (
            <div className="embed-field">
              <label className="embed-pin">
                <input
                  type="checkbox"
                  checked={pin}
                  onChange={(event) => setPin(event.target.checked)}
                />
                <span>Show the chart with the filters set on the dashboard now</span>
              </label>
              {pin && (
                <ul className="embed-pinned">
                  {filters.map((entry) => (
                    <li key={entry.name}>
                      <span>{entry.label}</span> <code>{entry.value}</code>
                    </li>
                  ))}
                </ul>
              )}
              <p className="embed-hint">
                {pin
                  ? 'They are fixed in the link: it always shows the chart for these values.'
                  : 'The link shows the chart at the dashboard’s defaults, and a chart that needs a filter with no default stays empty.'}
              </p>
            </div>
          )}
          <div className="embed-row is-look">
            <div className="embed-field">
              <span aria-hidden="true">Style</span>
              <Segmented
                name="embed-style"
                legend="Style"
                value={look}
                onChange={setLook}
                options={[
                  ['neubrutal', 'Neubrutal'],
                  ['editorial', 'Editorial'],
                ]}
              />
            </div>
            <div className="embed-field">
              <span aria-hidden="true">Theme</span>
              <Segmented
                name="embed-theme"
                legend="Theme"
                value={theme}
                onChange={setTheme}
                disabled={look !== 'editorial'}
                options={[
                  ['system', 'Match visitor'],
                  ['light', 'Light'],
                  ['dark', 'Dark'],
                ]}
              />
            </div>
            <button type="submit" className="studio-button primary" disabled={busy}>
              {busy ? 'Making…' : 'Make link'}
            </button>
          </div>
          {look !== 'editorial' && (
            <p className="embed-hint">Neubrutal is always light. Choose Editorial for a dark theme.</p>
          )}
        </form>

        {fresh && (
          <section className="embed-fresh" ref={freshRef} aria-live="polite">
            <header>
              <strong>Your link</strong>
              <span className="embed-once">Shown once</span>
            </header>

            <div className="embed-field">
              <div className="embed-fieldhead">
                <span>Link</span>
                <button type="button" className="studio-button" onClick={() => void copy('link', link)}>
                  {copied === 'link' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copied === 'link' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <textarea
                className="studio-input mono"
                readOnly
                rows={2}
                value={link}
                aria-label="Link"
                onFocus={(event) => event.currentTarget.select()}
              />
            </div>

            <div className="embed-field">
              <div className="embed-fieldhead">
                <span>Embed code</span>
                <button type="button" className="studio-button" onClick={() => void copy('snippet', snippet)}>
                  {copied === 'snippet' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copied === 'snippet' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <textarea
                className="studio-input mono"
                readOnly
                rows={8}
                value={snippet}
                aria-label="Embed code"
                onFocus={(event) => event.currentTarget.select()}
              />
            </div>
            <p className="embed-hint">
              The link is not kept and cannot be shown again. Changing the style or theme above updates it.
            </p>
          </section>
        )}

        <section className="embed-links">
          <h3>
            Active links
            {live.length > 0 && <span className="embed-count">{live.length}</span>}
          </h3>
          {listed === null ? (
            <p className="embed-empty">Loading…</p>
          ) : live.length === 0 ? (
            <p className="embed-empty">No active links.</p>
          ) : (
            <ul className="embed-list">{live.map(row)}</ul>
          )}
          {ended.length > 0 && (
            <>
              <button
                type="button"
                className="embed-toggle"
                aria-expanded={showEnded}
                onClick={() => setShowEnded((open) => !open)}
              >
                {showEnded ? 'Hide' : 'Show'} {ended.length} ended {ended.length === 1 ? 'link' : 'links'}
              </button>
              {showEnded && <ul className="embed-list">{ended.map(row)}</ul>}
            </>
          )}
        </section>
      </div>
    </dialog>
  );
}
