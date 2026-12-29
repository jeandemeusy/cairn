'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Download, FileUp, Link2, PackageOpen, Trash2 } from 'lucide-react';

import { api, ApiError } from '../../api';
import { useNav } from '../../nav';
import { useSession } from '../../session';
import type { Plan } from './bundle-plan';
import { BundleReview } from './bundle-review';

type Installed = {
  name: string;
  dashboards: Array<{ slug: string; title: string }>;
  queries: number;
  charts: number;
};

/** Whether the file a bundle was imported from has changed since. */
type Update = {
  name: string;
  source: string | null;
  state: 'current' | 'available' | 'unknown';
  error?: string;
};

type RetireItem = {
  kind: 'query' | 'fragment' | 'chart' | 'dashboard';
  name: string;
  title: string;
  reason?: string;
};

type Retirement = { archive: RetireItem[]; keep: RetireItem[] };

/**
 * Bundles: dashboards with their charts and queries, as one file another
 * Cairn made. Importing one, from a file or a URL, first shows what it would
 * create, update or replace; importing it creates ordinary saved queries and
 * charts, edited like any other. Any dashboard can be exported as a bundle
 * from its Share menu. Removing a bundle archives what it created, except
 * what something outside it still uses; a newer file of a bundle archives
 * what it dropped the same way.
 */
export function BundleSettings() {
  const { user } = useSession();
  const { dashboardsChanged } = useNav();
  const router = useRouter();
  const [installed, setInstalled] = useState<Installed[] | null>(null);
  /** Null while the files are downloaded, which can take some seconds. */
  const [updates, setUpdates] = useState<Map<string, Update> | null>(null);
  const [revision, setRevision] = useState(0);
  const [url, setUrl] = useState('');
  const [bundle, setBundle] = useState<unknown>(null);
  /** The URL the previewed bundle was downloaded from, if it was. */
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{
    name: string;
    title: string;
    plan: Retirement | null;
    busy: boolean;
  } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const importing = useRef<HTMLElement>(null);

  const askRemove = async (name: string, title: string) => {
    setError(null);
    setMessage(null);
    setRemoving({ name, title, plan: null, busy: true });
    try {
      const { plan } = await api<{ plan: Retirement }>(
        `/api/v1/bundles/${name}`,
      );
      setRemoving({ name, title, plan, busy: false });
    } catch (failure) {
      setRemoving(null);
      setError((failure as ApiError).message);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setRemoving({ ...removing, busy: true });
    try {
      const { report } = await api<{ report: Retirement }>(
        `/api/v1/bundles/${removing.name}`,
        { method: 'DELETE' },
      );
      setMessage(
        `${removing.title}: ${report.archive.length} archived${report.keep.length ? `, ${report.keep.length} kept because something else uses them` : ''}. Archived queries are listed under Queries → Show archived.`,
      );
      setRemoving(null);
      setRevision((value) => value + 1);
      dashboardsChanged();
    } catch (failure) {
      setRemoving({ ...removing, busy: false });
      setError((failure as ApiError).message);
    }
  };

  useEffect(() => {
    if (!user) return;
    let live = true;
    api<{ bundles: Installed[] }>('/api/v1/bundles')
      .then(({ bundles }) => live && setInstalled(bundles))
      .catch((failure: ApiError) => live && setError(failure.message));
    return () => {
      live = false;
    };
  }, [user, revision]);

  useEffect(() => {
    if (!user) return;
    let live = true;
    api<{ updates: Update[] }>('/api/v1/bundles/updates')
      .then(
        ({ updates: list }) =>
          live && setUpdates(new Map(list.map((entry) => [entry.name, entry]))),
      )
      // The page works without: a bundle can still be imported by hand.
      .catch(() => live && setUpdates(new Map()));
    return () => {
      live = false;
    };
  }, [user, revision]);

  /** Shows what the update would change, where any import shows it. */
  const review = async (source: string) => {
    setUrl(source);
    importing.current?.scrollIntoView({ behavior: 'smooth' });
    await preview({ url: source });
  };

  const preview = async (body: { bundle?: unknown; url?: string }) => {
    setBusy('reading');
    setError(null);
    setMessage(null);
    setPlan(null);
    setSourceUrl(null);
    try {
      const answer = await api<{ plan: Plan; bundle: unknown }>(
        '/api/v1/bundles/preview',
        { method: 'POST', body },
      );
      setPlan(answer.plan);
      setBundle(answer.bundle);
      setSourceUrl(body.url ?? null);
    } catch (failure) {
      setError((failure as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const readFile = async (picked: File | undefined) => {
    if (!picked) return;
    if (picked.size > 5 * 1024 * 1024) {
      setError('The bundle is larger than 5 MB');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await picked.text());
    } catch {
      setError(`${picked.name} is not JSON`);
      return;
    }
    await preview({ bundle: parsed });
  };

  const install = async (options: {
    replace: boolean;
    publish: boolean;
    keep: string[];
  }) => {
    if (!plan || !bundle) return;
    setBusy('importing');
    setError(null);
    try {
      const { report } = await api<{
        report: {
          dashboard: string;
          created: string[];
          updated: string[];
          unchanged: string[];
          archived: string[];
        };
      }>('/api/v1/bundles', {
        method: 'POST',
        body: {
          // A bundle previewed from a URL is installed from it again (the
          // digest pins the content), so the recorded source stays the URL.
          ...(sourceUrl ? { url: sourceUrl } : { bundle }),
          ...options,
          digest: plan.digest,
        },
      });
      setMessage(
        `${plan.title}: ${report.created.length} created, ${report.updated.length} updated, ${report.unchanged.length} unchanged${report.archived.length ? `, ${report.archived.length} archived` : ''}. Its queries are running now; charts fill in as their results are stored.${options.publish || report.created.length === 0 ? '' : ' What it created is private: only editors see it until you change its visibility.'}`,
      );
      setPlan(null);
      setBundle(null);
      setSourceUrl(null);
      setUrl('');
      setRevision((value) => value + 1);
      dashboardsChanged();
      router.push(`/dashboards/${report.dashboard}`);
    } catch (failure) {
      setError((failure as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="studio-page studio-medium">
      <header className="page-head">
        <div>
          <h1>Bundles</h1>
          <p className="studio-muted">
            A bundle is a dashboard with its charts and the queries behind them,
            as one file, made on another Cairn. Import one from a file or a
            URL; export any of your dashboards from its Share menu.
          </p>
        </div>
      </header>
      {user === null && (
        <p className="studio-muted">
          <Link href="/login?next=/settings/bundles">Sign in</Link> to
          import or export bundles.
        </p>
      )}
      {error && <p className="studio-error">{error}</p>}
      {message && <output className="studio-muted">{message}</output>}

      {user && (
        <section className="studio-card bundle-import" ref={importing}>
          {plan ? (
            <BundleReview
              key={plan.digest}
              plan={plan}
              source={sourceUrl}
              busy={busy !== null}
              onImport={(options) => void install(options)}
              onCancel={() => {
                setPlan(null);
                setBundle(null);
              }}
            />
          ) : (
            <>
              <h2>Import a bundle</h2>
              <div className="bundle-sources">
                <button
                  type="button"
                  className="studio-button"
                  disabled={busy !== null}
                  onClick={() => file.current?.click()}
                >
                  <FileUp size={14} aria-hidden="true" /> Choose a file…
                </button>
                <input
                  ref={file}
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(event) => {
                    void readFile(event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
                <span className="studio-muted">or</span>
                <form
                  className="bundle-url"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (url.trim()) void preview({ url });
                  }}
                >
                  <Link2 size={14} aria-hidden="true" />
                  <input
                    className="studio-input"
                    type="url"
                    placeholder="https://…/dashboard.cairn.json"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    aria-label="Bundle URL"
                  />
                  <button
                    type="submit"
                    className="studio-button"
                    disabled={busy !== null || !url.trim()}
                  >
                    {busy === 'reading' ? 'Reading…' : 'Read'}
                  </button>
                </form>
              </div>
            </>
          )}
        </section>
      )}

      {user && installed && (
        <section className="bundle-list">
          <h2>Imported</h2>
          {installed.length === 0 && (
            <p className="studio-muted">No bundle imported yet.</p>
          )}
          {installed.map((entry) => {
            const title = entry.dashboards[0]?.title ?? entry.name;
            const open = removing?.name === entry.name;
            const update = updates?.get(entry.name);
            const source = update?.source ?? null;
            return (
              <div key={entry.name} className="bundle">
                <PackageOpen size={18} aria-hidden="true" />
                <div>
                  <strong>{title}</strong>
                  {update?.state === 'available' && (
                    <span className="badge pending">Update available</span>
                  )}
                  <p className="studio-muted">
                    {entry.dashboards.map((dashboard, at) => (
                      <span key={dashboard.slug}>
                        {at > 0 && ', '}
                        <Link href={`/dashboards/${dashboard.slug}`}>
                          {dashboard.title}
                        </Link>
                      </span>
                    ))}
                    {entry.dashboards.length > 0 && ' · '}
                    {entry.charts} chart{entry.charts === 1 ? '' : 's'},{' '}
                    {entry.queries} quer{entry.queries === 1 ? 'y' : 'ies'}.
                    {update &&
                      (source === null
                        ? ' Imported from a file: import it from its URL to be told when it changes.'
                        : update.error
                          ? ` Could not check for an update: ${update.error}`
                          : update.state === 'current' && ' Up to date.')}
                  </p>
                  {open && removing.plan && (
                    <div className="bundle-plan">
                      <p>
                        Removing it archives {removing.plan.archive.length} item
                        {removing.plan.archive.length === 1 ? '' : 's'}. Lists
                        are kept, values and all.
                      </p>
                      <ul>
                        {[...removing.plan.archive, ...removing.plan.keep].map(
                          (item) => (
                            <li key={`${item.kind}:${item.name}`}>
                              <span
                                className={`plan-action ${item.reason ? 'keep' : 'archive'}`}
                              >
                                {item.reason ? 'Kept' : 'Archived'}
                              </span>
                              <span className="plan-kind">{item.kind}</span>
                              <span className="plan-title" title={item.name}>
                                {item.title}
                                {item.reason && (
                                  <small className="studio-muted">
                                    {' '}
                                    · {item.reason}
                                  </small>
                                )}
                              </span>
                            </li>
                          ),
                        )}
                      </ul>
                      <div className="bundle-actions">
                        <button
                          type="button"
                          className="studio-button danger"
                          disabled={removing.busy}
                          onClick={() => void remove()}
                        >
                          {removing.busy ? 'Removing…' : 'Remove'}
                        </button>
                        <button
                          type="button"
                          className="studio-button"
                          disabled={removing.busy}
                          onClick={() => setRemoving(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                {!open && (
                  <div className="bundle-buttons">
                    {update?.state === 'available' && source && (
                      <button
                        type="button"
                        className="studio-button"
                        disabled={busy !== null}
                        onClick={() => void review(source)}
                      >
                        <Download size={13} aria-hidden="true" /> Review update
                      </button>
                    )}
                    <button
                      type="button"
                      className="studio-button"
                      disabled={removing?.busy}
                      onClick={() => void askRemove(entry.name, title)}
                    >
                      <Trash2 size={13} aria-hidden="true" /> Remove…
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </main>
  );
}
