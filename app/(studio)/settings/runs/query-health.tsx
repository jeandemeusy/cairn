'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../api';
import { useFailing } from '../../failing';
import { RunTimes } from './run-times';

type Source = {
  id: string;
  status: string;
  stale: boolean;
  error?: string;
  lastAttempt?: { status: string; error: string | null } | null;
};
type Health = {
  slug: string;
  title: string;
  networks: Source[];
  dashboards: { slug: string; title: string }[];
};
type Problem = { query: Health; source: Source };
type Cause = {
  key: string;
  kind: 'failed' | 'stale' | 'other';
  text: string;
  problems: Problem[];
};

/** Why a stored result is not good, in one sentence, or null when it is. */
function causeOf(source: Source): { kind: Cause['kind']; text: string } | null {
  if (source.lastAttempt?.status === 'failed')
    return {
      kind: 'failed',
      text: source.lastAttempt.error?.trim() || 'The last run failed',
    };
  if (source.stale) return { kind: 'stale', text: 'The stored result is stale' };
  if (source.status !== 'ready')
    return { kind: 'other', text: source.error ?? source.status };
  return null;
}

const SEVERITY: Record<Cause['kind'], number> = { failed: 0, other: 1, stale: 2 };
const KIND_LABEL: Record<Cause['kind'], string> = {
  failed: 'Failed',
  other: 'Not ready',
  stale: 'Stale',
};
/** Rows of a cause shown before the rest fold behind a button. */
const ROWS_SHOWN = 6;

function CauseGroup({ cause, open }: { cause: Cause; open: boolean }) {
  const [all, setAll] = useState(false);
  const queries = new Set(cause.problems.map((entry) => entry.query.slug)).size;
  const sources = [...new Set(cause.problems.map((entry) => entry.source.id))];
  const rows = all ? cause.problems : cause.problems.slice(0, ROWS_SHOWN);
  return (
    <details className={`health-cause ${cause.kind}`} open={open}>
      <summary>
        <span className="health-kind">{KIND_LABEL[cause.kind]}</span>
        <span className="health-text" title={cause.text}>
          {cause.text}
        </span>
        <span className="health-count">
          {queries} {queries === 1 ? 'query' : 'queries'}
          {sources.length > 0 && ` · ${sources.join(', ')}`}
        </span>
      </summary>
      <ul className="health-rows">
        {rows.map(({ query, source }) => (
          <li key={`${query.slug}:${source.id}`}>
            <Link href={`/queries/${query.slug}`}>{query.title}</Link>
            <span className="health-source">{source.id}</span>
            <span className="health-dashboards">
              {query.dashboards.slice(0, 2).map((dashboard) => (
                <Link key={dashboard.slug} href={`/dashboards/${dashboard.slug}`}>
                  {dashboard.title}
                </Link>
              ))}
              {query.dashboards.length > 2 && (
                <span>+{query.dashboards.length - 2}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {cause.problems.length > ROWS_SHOWN && (
        <button
          type="button"
          className="health-more"
          onClick={() => setAll(!all)}
        >
          {all ? 'Show fewer' : `Show all ${cause.problems.length}`}
        </button>
      )}
    </details>
  );
}

export function QueryHealth({ enabled }: { enabled: boolean }) {
  const [data, setData] = useState<{ health: Health[] } | null>(null);
  const [error, setError] = useState('');
  // The groups below are queries only; a fragment that fails is nowhere in them.
  const fragments = useFailing(enabled).filter(
    (entry) => entry.kind === 'fragment',
  );
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api<{ health: Health[] }>('/api/v1/runs/health')
      .then((result) => {
        if (live) setData(result);
      })
      .catch((failure: ApiError) => {
        if (live) setError(failure.message);
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  // Problems gathered by what is wrong, not listed one by one: a single broken
  // table or source fails every query reading it, and that is one finding.
  const { causes, total, broken } = useMemo(() => {
    const byKey = new Map<string, Cause>();
    const brokenQueries = new Set<string>();
    for (const query of data?.health ?? [])
      for (const source of query.networks) {
        const cause = causeOf(source);
        if (!cause) continue;
        brokenQueries.add(query.slug);
        const key = `${cause.kind}:${cause.text}`;
        const group = byKey.get(key) ?? { key, ...cause, problems: [] };
        group.problems.push({ query, source });
        byKey.set(key, group);
      }
    return {
      causes: [...byKey.values()].sort(
        (a, b) =>
          SEVERITY[a.kind] - SEVERITY[b.kind] ||
          b.problems.length - a.problems.length,
      ),
      total: data?.health.length ?? 0,
      broken: brokenQueries.size,
    };
  }, [data]);
  if (!enabled) return null;
  return (
    <section className="query-health">
      <h2>Stored result health</h2>
      <p className="studio-muted">
        Status of default parameter values on each configured data source. Other
        parameter combinations can have different results.
      </p>
      {fragments.length > 0 && (
        <div className="studio-error">
          Stored fragments that keep failing:{' '}
          {fragments
            .map((entry) => `${entry.title} on ${entry.network}`)
            .join(', ')}
          . The errors are under <Link href="/settings/runs/stored">Stored data</Link>.
        </div>
      )}
      {error && <p className="studio-error">{error}</p>}
      {!data && !error && <p className="studio-muted">Checking results…</p>}
      {data &&
        (causes.length ? (
          <div className="studio-card health-card">
            <div className="health-summary">
              <strong>
                {broken} of {total} {total === 1 ? 'query' : 'queries'} need
                attention
              </strong>
              <span className="health-meter" aria-hidden="true">
                <i style={{ width: `${(100 * (total - broken)) / total}%` }} />
              </span>
              <span className="studio-muted">
                {total - broken} healthy · {causes.length}{' '}
                {causes.length === 1 ? 'cause' : 'causes'}
              </span>
            </div>
            {causes.map((cause, index) => (
              <CauseGroup
                key={cause.key}
                cause={cause}
                open={causes.length === 1 || index === 0}
              />
            ))}
          </div>
        ) : (
          <p className="health-ok">
            All {total} {total === 1 ? 'query is' : 'queries are'} healthy for
            default parameter values.
          </p>
        ))}
      <RunTimes />
    </section>
  );
}
