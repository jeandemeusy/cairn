'use client';

import Link from 'next/link';

import type { Dependent } from '../api';

/** What saving a new fragment version reaches: the queries and dashboards that use it. */
export function FragmentImpact({ dependents }: { dependents: Dependent[] }) {
  return (
    <details className="fragment-impact studio-card">
      <summary>
        Change impact: {dependents.length} dependent{' '}
        {dependents.length === 1 ? 'item' : 'items'}
      </summary>
      <p className="studio-muted">
        Saving a new fragment version makes dependent stored results stale.
        Scheduled queries will rerun.
      </p>
      {dependents.length === 0 ? (
        <p>No dependent queries or fragments.</p>
      ) : (
        <ul>
          {dependents.map((entry) => (
            <li key={entry.slug}>
              <Link href={`/queries/${entry.slug}`}>{entry.title}</Link>{' '}
              {entry.direct ? '(direct)' : '(through another fragment)'}
              {entry.dashboards.length > 0 && (
                <>
                  {' '}
                  · dashboards:{' '}
                  {entry.dashboards.map((dashboard, index) => (
                    <span key={dashboard.slug}>
                      {index > 0 && ', '}
                      <Link href={`/dashboards/${dashboard.slug}`}>
                        {dashboard.title}
                      </Link>
                    </span>
                  ))}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
