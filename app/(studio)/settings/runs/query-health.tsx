'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../api';
import { countKinds, useFailing } from '../../failing';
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
type Problem = {
  query: Pick<Health, 'slug' | 'title' | 'dashboards'> & {
    kind: 'query' | 'fragment';
  };
  source: Pick<Source, 'id'>;
};
type Cause = {
  key: string;
  kind: 'failed' | 'stale' | 'other';
  text: string;
  problems: Problem[];
};

/** Why a run failed, for one that did not say. */
const FAILED = 'The last run failed';

/** Why a stored result is not good, in one sentence, or null when it is. */
function causeOf(source: Source): { kind: Cause['kind']; text: string } | null {
  if (source.lastAttempt?.status === 'failed')
    return {
      kind: 'failed',
      text: source.lastAttempt.error?.trim() || FAILED,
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
          {countKinds(cause.problems.map((entry) => entry.query))}
          {sources.length > 0 && ` · ${sources.join(', ')}`}
        </span>
      </summary>
      <ul className="health-rows">
        {rows.map(({ query, source }) => (
          <li key={`${query.slug}:${source.id}`}>
            <span>
              <Link href={`/queries/${query.slug}`}>{query.title}</Link>
              {query.kind === 'fragment' && (
                <small className="studio-muted"> fragment</small>
              )}
            </span>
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
  const failing = useFailing(enabled);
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
  const { causes, total, broken, attention } = useMemo(() => {
    const byKey = new Map<string, Cause>();
    const brokenQueries = new Set<string>();
    const listed = new Set<string>();
    const add = (
      { kind, text }: Pick<Cause, 'kind' | 'text'>,
      problem: Problem,
    ) => {
      const key = `${kind}:${text}`;
      const group = byKey.get(key) ?? { key, kind, text, problems: [] };
      group.problems.push(problem);
      byKey.set(key, group);
      listed.add(`${problem.query.slug}:${problem.source.id}`);
      if (problem.query.kind === 'query') brokenQueries.add(problem.query.slug);
    };
    for (const query of data?.health ?? [])
      for (const source of query.networks) {
        const cause = causeOf(source);
        if (!cause) continue;
        add(cause, { query: { ...query, kind: 'query' }, source });
      }
    // What the sidebar counts and the stored results above do not show, stored
    // fragments first of all: the two must not disagree.
    for (const { slug, title, kind, network, error: why } of failing) {
      if (listed.has(`${slug}:${network}`)) continue;
      const dashboards =
        data?.health.find((query) => query.slug === slug)?.dashboards ?? [];
      add(
        { kind: 'failed', text: why?.trim() || FAILED },
        { query: { slug, title, kind, dashboards }, source: { id: network } },
      );
    }
    return {
      causes: [...byKey.values()].sort(
        (a, b) =>
          SEVERITY[a.kind] - SEVERITY[b.kind] ||
          b.problems.length - a.problems.length,
      ),
      total: data?.health.length ?? 0,
      broken: brokenQueries.size,
      attention: countKinds(
        [...byKey.values()].flatMap((cause) =>
          cause.problems.map((entry) => entry.query),
        ),
      ),
    };
  }, [data, failing]);
  if (!enabled) return null;
  return (
    <section className="query-health">
      <h2>Stored result health</h2>
      <p className="studio-muted">
        Status of default parameter values on each configured data source. Other
        parameter combinations can have different results.
      </p>
      {error && <p className="studio-error">{error}</p>}
      {!data && !error && <p className="studio-muted">Checking results…</p>}
      {data &&
        (causes.length ? (
          <div className="studio-card health-card">
            <div className="health-summary">
              <strong>
                {attention} to look at
              </strong>
              <span className="health-meter" aria-hidden="true">
                <i style={{ width: `${(100 * (total - broken)) / total}%` }} />
              </span>
              <span className="studio-muted">
                {total - broken} of {total} queries healthy · {causes.length}{' '}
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
