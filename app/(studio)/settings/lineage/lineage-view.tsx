'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  ChartColumn,
  Database,
  LayoutDashboard,
  Puzzle,
  Search,
  Table2,
  type LucideIcon,
} from 'lucide-react';

import type { LineageKind, LineageNode } from '../../api';
import { useLineage } from '../../lineage-data';
import { useSession } from '../../session';
import {
  around,
  graphOf,
  KINDS,
  overviewOf,
  search,
  type Entry,
  type Graph,
} from './lineage-model';

/**
 * Lineage, one item at a time: what it is made from on its left, what uses it
 * on its right, and where that starts and ends at the edges. Any of them can be
 * picked in turn. With nothing picked, an overview to start from.
 *
 * The whole graph is never drawn: past a few dozen items its lines say nothing.
 */

const ICONS: Record<LineageKind, LucideIcon> = {
  table: Table2,
  fragment: Puzzle,
  query: Database,
  chart: ChartColumn,
  dashboard: LayoutDashboard,
};
const PLURAL: Record<LineageKind, string> = {
  table: 'Tables',
  fragment: 'Fragments',
  query: 'Queries',
  chart: 'Charts',
  dashboard: 'Dashboards',
};
/** Rows of an overview list shown before the rest fold behind a button. */
const ROWS_SHOWN = 10;

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

const hrefOf = (id: string | null) =>
  id ? `/settings/lineage?focus=${encodeURIComponent(id)}` : '/settings/lineage';

/** Moves within the page at once; anything but a plain click is a real link. */
function go(event: MouseEvent, id: string | null) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  window.history.pushState(null, '', hrefOf(id));
  window.scrollTo(0, 0);
}

function NodeLink({
  node,
  small = false,
  children,
}: {
  node: LineageNode;
  small?: boolean;
  children?: ReactNode;
}) {
  const Icon = ICONS[node.kind];
  return (
    <a
      className={`${small ? 'lineage-small' : 'lineage-node'} kind-${node.kind}`}
      href={hrefOf(node.id)}
      title={node.description || node.label}
      onClick={(event) => go(event, node.id)}
    >
      <Icon size={small ? 11 : 13} aria-hidden="true" />
      <span>{node.label}</span>
      {children && <small>{children}</small>}
    </a>
  );
}

function EntryRow({ entry }: { entry: Entry }) {
  return (
    <li>
      <NodeLink node={entry.node}>
        {[
          entry.charts.length > 0 && count(entry.charts.length, 'chart'),
          entry.filter && 'fills a filter',
        ]
          .filter(Boolean)
          .join(' · ')}
      </NodeLink>
      {entry.charts.length > 0 && (
        <ul className="lineage-charts">
          {entry.charts.map((chart) => (
            <li key={chart.id}>
              <NodeLink node={chart} small />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Far({
  label,
  side,
  nodes,
}: {
  label: string;
  side: 'start' | 'end';
  nodes: LineageNode[];
}) {
  return (
    <section className={`lineage-far ${side}`}>
      <h2>{label}</h2>
      <ul>
        {nodes.map((node) => (
          <li key={node.id}>
            <NodeLink node={node} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Item({ graph, node }: { graph: Graph; node: LineageNode }) {
  const { tables, inputs, helpers, users, dashboards, affected } = useMemo(
    () => around(graph, node.id),
    [graph, node.id],
  );
  const { user } = useSession();
  const Icon = ICONS[node.kind];
  const reads = inputs.length + helpers.length > 0;
  return (
    <>
      <p className="lineage-back">
        <a href={hrefOf(null)} onClick={(event) => go(event, null)}>
          <ArrowLeft size={13} aria-hidden="true" /> Overview
        </a>
      </p>
      <div
        className={`lineage-flow ${tables.length ? 'has-start' : ''} ${
          dashboards.length ? 'has-end' : ''
        }`}
      >
        {tables.length > 0 && (
          <Far label="From tables" side="start" nodes={tables} />
        )}
        {node.kind !== 'table' && (
          <section className="lineage-side inputs">
            <h2>Made from</h2>
            {reads ? (
              <ul>
                {inputs.map((entry) => (
                  <EntryRow key={entry.node.id} entry={entry} />
                ))}
                {helpers.length > 0 && (
                  <li>
                    <details className="lineage-helpers">
                      <summary>
                        <Puzzle size={13} aria-hidden="true" />
                        {count(helpers.length, 'built-in helper')}
                      </summary>
                      <ul className="lineage-charts">
                        {helpers.map((helper) => (
                          <li key={helper.id}>
                            <NodeLink node={helper} small />
                          </li>
                        ))}
                      </ul>
                    </details>
                  </li>
                )}
              </ul>
            ) : (
              <p className="studio-muted">
                {user ? 'Reads nothing.' : 'Nothing you can see.'}
              </p>
            )}
          </section>
        )}
        <section
          className={`lineage-item ${reads ? 'has-inputs' : ''} ${
            users.length ? 'has-users' : ''
          }`}
        >
          <h2>{node.kind}</h2>
          <div className="lineage-card">
            <h3>
              <Icon size={15} aria-hidden="true" /> {node.label}
            </h3>
            {node.kind !== 'chart' && node.detail && (
              <code>{node.detail}</code>
            )}
            {node.description && <p>{node.description}</p>}
            {affected.charts > 0 && (
              <p className="lineage-impact">
                A change here shows on{' '}
                <strong>{count(affected.charts, 'chart')}</strong>
                {affected.dashboards > 0 && (
                  <>
                    {' '}
                    across{' '}
                    <strong>{count(affected.dashboards, 'dashboard')}</strong>
                  </>
                )}
                .
              </p>
            )}
            {node.kind !== 'table' && (
              <Link className="studio-button" href={node.href}>
                Open <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            )}
          </div>
        </section>
        {node.kind !== 'dashboard' && (
          <section className="lineage-side users">
            <h2>Used by</h2>
            {users.length ? (
              <ul>
                {users.map((entry) => (
                  <EntryRow key={entry.node.id} entry={entry} />
                ))}
              </ul>
            ) : (
              <p className="studio-muted">
                {user ? 'Nothing uses it.' : 'Nothing you can see.'}
              </p>
            )}
          </section>
        )}
        {dashboards.length > 0 && (
          <Far label="Ends up on" side="end" nodes={dashboards} />
        )}
      </div>
    </>
  );
}

function List({
  title,
  about,
  rows,
}: {
  title: string;
  about?: string;
  rows: Array<{ node: LineageNode; note: string }>;
}) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const shown = all || rows.length <= ROWS_SHOWN + 2 ? rows : rows.slice(0, ROWS_SHOWN);
  return (
    <section className="studio-card lineage-list">
      <h2>
        {title} <span>{rows.length}</span>
      </h2>
      {about && <p className="studio-muted">{about}</p>}
      <ul>
        {shown.map(({ node, note }) => (
          <li key={node.id}>
            <NodeLink node={node}>{note}</NodeLink>
          </li>
        ))}
      </ul>
      {shown.length < rows.length && (
        <button type="button" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </section>
  );
}

function Overview({ graph }: { graph: Graph }) {
  const { dashboards, shared, tables, unused } = useMemo(
    () => overviewOf(graph),
    [graph],
  );
  const { user } = useSession();
  return (
    <div className="lineage-overview">
      <div>
        <List
          title="Dashboards"
          rows={dashboards.map(({ node, charts, queries }) => ({
            node,
            note: `${count(charts, 'chart')} from ${count(queries, 'query', 'queries')}`,
          }))}
        />
        <List
          title="Tables"
          rows={tables.map(({ node, readers }) => ({
            node,
            note: `read by ${readers}`,
          }))}
        />
      </div>
      <div>
        <List
          title="Shared"
          about="What several dashboards depend on: a change here shows on all of them."
          rows={shared.map((entry) => ({
            node: entry.node,
            note: `${count(entry.dashboards, 'dashboard')} · ${count(entry.charts, 'chart')}`,
          }))}
        />
        {/* A reader is not shown what is private, which may be what uses it. */}
        {user && (
          <List
            title="Used by nothing"
            about="No dashboard, chart or query reads these."
            rows={unused.map((node) => ({ node, note: node.kind }))}
          />
        )}
      </div>
    </div>
  );
}

function Results({ graph, text }: { graph: Graph; text: string }) {
  const found = useMemo(() => search(graph, text), [graph, text]);
  if (!found.length)
    return <p className="studio-muted">Nothing matches “{text.trim()}”.</p>;
  return (
    <div className="lineage-results">
      {[...KINDS].reverse().map((kind) => (
        <List
          key={kind}
          title={PLURAL[kind]}
          rows={found
            .filter((node) => node.kind === kind)
            .map((node) => ({
              node,
              note: kind === 'chart' ? node.detail : '',
            }))}
        />
      ))}
    </div>
  );
}

export function LineageView() {
  const { lineage, error } = useLineage();
  const { user } = useSession();
  const focus = useSearchParams().get('focus');
  // What is typed belongs to the item it was typed on: picking one ends it.
  const [typed, setTyped] = useState<{ focus: string | null; text: string }>({
    focus,
    text: '',
  });
  const text = typed.focus === focus ? typed.text : '';
  const graph = useMemo(() => (lineage ? graphOf(lineage) : null), [lineage]);
  const node = focus ? graph?.byId.get(focus) : undefined;
  return (
    <main className="studio-page lineage-page">
      <header className="page-head">
        <div>
          <h1>Lineage</h1>
          <p className="studio-muted">
            What something is made from, and what would change with it.
            {user === null &&
              ' Tables and private queries are listed for editors.'}
          </p>
        </div>
        <label className="lineage-filter">
          <Search size={14} aria-hidden="true" />
          <input
            className="studio-input"
            type="search"
            placeholder="Find a table, query, chart…"
            value={text}
            onChange={(event) => setTyped({ focus, text: event.target.value })}
            aria-label="Find an item"
          />
        </label>
      </header>
      {error && <p className="studio-error">{error}</p>}
      {!lineage && !error && <p className="studio-muted">Loading…</p>}
      {lineage && !lineage.nodes.length && (
        <p className="studio-muted">Nothing saved yet.</p>
      )}
      {graph && graph.nodes.length > 0 && (
        <>
          {focus && !node && !text.trim() && (
            <p className="studio-muted">
              That item is gone, or you cannot see it.
            </p>
          )}
          {text.trim() ? (
            <Results graph={graph} text={text} />
          ) : node ? (
            <Item key={node.id} graph={graph} node={node} />
          ) : (
            <Overview graph={graph} />
          )}
        </>
      )}
    </main>
  );
}
