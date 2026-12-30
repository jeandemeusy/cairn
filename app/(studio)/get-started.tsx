import { ArrowRight, Database, LayoutDashboard, PackageOpen } from 'lucide-react';
import Link from 'next/link';

const WAYS = [
  {
    href: '/settings/bundles',
    icon: PackageOpen,
    title: 'Import a bundle',
    text: 'A dashboard with its charts and queries, from a file or a URL. The quickest way to see something.',
  },
  {
    href: '/queries/new',
    icon: Database,
    title: 'Write a query',
    text: 'SQL on your data, stored each time it runs. Charts are drawn from its result.',
  },
  {
    href: '/dashboards?new',
    icon: LayoutDashboard,
    title: 'Create a dashboard',
    text: 'An empty page for the charts of your queries.',
  },
];

/** Home without a dashboard to show: what whoever is looking can do about it. */
export function GetStarted({ reader }: { reader: 'visitor' | 'viewer' | 'editor' }) {
  if (reader !== 'editor')
    return (
      <section className="landing-section">
        <div className="landing-empty">
          <LayoutDashboard size={18} aria-hidden="true" />
          {reader === 'visitor' ? (
            <>
              <strong>Nothing is public here yet</strong>
              <span>
                <Link href="/login?next=/">Sign in</Link> to see what is shared
                with your account.
              </span>
            </>
          ) : (
            <>
              <strong>No dashboards yet</strong>
              <span>They show here once an editor has added one.</span>
            </>
          )}
        </div>
      </section>
    );
  return (
    <section className="landing-section">
      <div className="landing-section-head">
        <h2>Get started</h2>
      </div>
      <p className="landing-hint">
        This Cairn has no dashboards yet. Three ways to a first one:
      </p>
      <ul className="landing-cards get-started">
        {WAYS.map((way) => (
          <li key={way.href}>
            <Link href={way.href}>
              <way.icon size={18} aria-hidden="true" />
              <strong>
                {way.title} <ArrowRight size={14} aria-hidden="true" />
              </strong>
              <span>{way.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
