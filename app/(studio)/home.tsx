'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Clock3, LayoutDashboard, Search } from 'lucide-react';
import { api, type DashboardRecord, type QuerySummary } from './api';
import { Attention } from './attention';
import { DashboardPreview, usePreview } from './dashboard-preview';
import { ItemCard } from './item-card';
import { usePersonal, type PersonalItem } from './personal';
import { pickDashboard } from './preview';
import { useSession } from './session';

/** How many recently viewed items show before "Show all". */
const RECENT_SHOWN = 5;

type Dashboard = Omit<DashboardRecord, 'widgets'> & {
  charts?: number;
};
export function Home() {
  const { user, member } = useSession();
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [queries, setQueries] = useState<QuerySummary[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [allRecent, setAllRecent] = useState(false);
  const favorites = usePersonal('favorites');
  const recent = usePersonal('recent');
  useEffect(() => {
    let live = true;
    Promise.all([
      api<{ dashboards: Dashboard[] }>('/api/v1/dashboards'),
      api<{ queries: QuerySummary[] }>('/api/v1/queries'),
    ])
      .then(([d, q]) => {
        if (live) {
          setDashboards(d.dashboards);
          setQueries(q.queries);
          setError('');
          setLoaded(true);
        }
      })
      .catch(() => {
        if (live) {
          setError('Could not load your Home.');
          setLoaded(true);
        }
      });
    return () => {
      live = false;
    };
  }, [member]);
  const find = (item: PersonalItem) =>
    item.kind === 'dashboard'
      ? dashboards.find((d) => d.slug === item.slug)
      : queries.find((q) => q.slug === item.slug);
  const cards = (items: PersonalItem[], showKind = true) =>
    items.flatMap((item) => {
      const record = find(item);
      if (!record) return [];
      const dashboard = item.kind === 'dashboard';
      return [
        <ItemCard
          key={`${item.kind}:${item.slug}`}
          href={`/${dashboard ? 'dashboards' : 'queries'}/${item.slug}`}
          kind={showKind ? (dashboard ? 'Dashboard' : 'Query') : undefined}
          title={record.title}
          description={record.description}
          meta={
            dashboard && 'charts' in record
              ? `${record.charts} chart${record.charts === 1 ? '' : 's'}`
              : !dashboard && 'refreshSeconds' in record
              ? `${
                  record.refreshSeconds
                    ? `Refreshes every ${record.refreshSeconds >= 60 ? `${Math.round(record.refreshSeconds / 60)} min` : `${record.refreshSeconds} sec`}`
                    : 'Manual refresh'
                }${record.version ? ` · v${record.version}` : ''}`
              : undefined
          }
          favorite={item}
        />,
      ];
    });
  const recentRows = recent.flatMap((item) => {
    const record = find(item);
    if (!record) return [];
    const dashboard = item.kind === 'dashboard';
    return [
      <li key={`${item.kind}:${item.slug}`}>
        <Link href={`/${dashboard ? 'dashboards' : 'queries'}/${item.slug}`}>
          {dashboard ? (
            <LayoutDashboard size={15} aria-hidden="true" />
          ) : (
            <Search size={15} aria-hidden="true" />
          )}
          <span className="recent-title">{record.title}</span>
          <span className="recent-kind">{dashboard ? 'Dashboard' : 'Query'}</span>
        </Link>
      </li>,
    ];
  });
  const favoriteCards = cards(favorites);
  const suggested = cards(
    dashboards.map((d) => ({ kind: 'dashboard', slug: d.slug })),
    false,
  );
  // A first visit, with nothing of one's own yet, is shown what a dashboard
  // looks like. Who is looking decides which, so that is waited for.
  const firstVisit = !favoriteCards.length && !recentRows.length;
  const ready = loaded && member !== undefined;
  const pick =
    ready && !error && firstVisit
      ? pickDashboard(dashboards, member !== null)
      : undefined;
  const preview = usePreview(
    pick?.charts ? pick.slug : undefined,
    member?.username ?? '',
  );
  const waiting = !ready || preview === undefined;
  const others = cards(
    dashboards
      .filter((d) => d.slug !== pick?.slug)
      .map((d) => ({ kind: 'dashboard', slug: d.slug })),
    false,
  );
  return (
    <main className="studio-page">
      <header className="page-head">
        <div>
          <h1>Home</h1>
          <p className="studio-muted">
            Pick up where you left off and keep your most useful work close.
          </p>
        </div>
      </header>
      <Attention enabled={Boolean(user)} />
      {error && <p className="studio-error">{error}</p>}
      {waiting && <p className="studio-muted">Loading…</p>}
      {!waiting && !error && pick && preview && (
        <>
          <DashboardPreview
            slug={pick.slug}
            title={pick.title}
            preview={preview}
          />
          {others.length > 0 && (
            <section className="landing-section">
              <div className="landing-section-head">
                <h2>Other dashboards</h2>
                <Link className="landing-more" href="/dashboards">
                  Browse all <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </div>
              <div className="landing-cards">{others}</div>
            </section>
          )}
        </>
      )}
      {!waiting && !error && !preview && (
        <div className="landing-columns">
          <section className="landing-section">
            <div className="landing-section-head">
              <h2>{favoriteCards.length ? 'Favorites' : 'Dashboards'}</h2>
              <Link className="landing-more" href="/dashboards">
                Browse all <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
            <p className="landing-hint">
              {favoriteCards.length
                ? 'The dashboards and queries you keep within reach.'
                : 'Choose a dashboard to get started. Star the ones you use most and they will wait for you here.'}
            </p>
            {(favoriteCards.length ? favoriteCards : suggested).length ? (
              <div className="landing-cards">
                {favoriteCards.length ? favoriteCards : suggested}
              </div>
            ) : (
              <p className="studio-muted">No dashboards available yet.</p>
            )}
          </section>
          <aside className="landing-section">
            <div className="landing-section-head">
              <h2>Recently viewed</h2>
            </div>
            <p className="landing-hint">On this browser.</p>
            {recentRows.length ? (
              <>
                <ul className={`recent-list${allRecent ? ' all' : ''}`}>
                  {allRecent ? recentRows : recentRows.slice(0, RECENT_SHOWN)}
                </ul>
                {recentRows.length > RECENT_SHOWN && (
                  <button
                    type="button"
                    className="landing-link recent-toggle"
                    onClick={() => setAllRecent(!allRecent)}
                  >
                    {allRecent
                      ? 'Show fewer'
                      : `Show all ${recentRows.length}`}
                  </button>
                )}
              </>
            ) : (
              <div className="landing-empty">
                <Clock3 size={18} aria-hidden="true" />
                <strong>Nothing viewed yet</strong>
                <span>Open a dashboard or query and it will appear here.</span>
              </div>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
