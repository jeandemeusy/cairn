'use client';

import { useMemo, useState } from 'react';
import { type QuerySummary, type SchemaTable } from '../api';
import { HelpTip } from '../help-tip';

/** The tables of the data source, the fragments and the built-ins, each inserted at the cursor. */
export function SchemaPanel({
  schema,
  status,
  fragments,
  lists,
  onInsert,
}: {
  schema: SchemaTable[];
  status: 'loading' | 'ready' | 'error';
  fragments: QuerySummary[];
  /** The lists a query can read, by name. */
  lists: Array<{ name: string; type: string }>;
  onInsert: (text: string) => void;
}) {
  const [schemaFilter, setSchemaFilter] = useState('');
  const visibleTables = useMemo(() => {
    const needle = schemaFilter.trim().toLowerCase();
    if (!needle) return schema;
    return schema.filter(
      (table) =>
        table.name.toLowerCase().includes(needle) ||
        table.schema.toLowerCase().includes(needle) ||
        table.description?.toLowerCase().includes(needle) ||
        table.columns.some((column) =>
          column.name.toLowerCase().includes(needle) || column.type.toLowerCase().includes(needle) || column.description?.toLowerCase().includes(needle),
        ),
    );
  }, [schema, schemaFilter]);
  const filtering = Boolean(schemaFilter.trim());
  const visibleFragments = useMemo(() => {
    const needle = schemaFilter.trim().toLowerCase();
    if (!needle) return fragments;
    return fragments.filter((fragment) =>
      `${fragment.slug} ${fragment.title}`.toLowerCase().includes(needle),
    );
  }, [fragments, schemaFilter]);
  const visibleLists = useMemo(() => {
    const needle = schemaFilter.trim().toLowerCase();
    if (!needle) return lists;
    return lists.filter((list) => list.name.toLowerCase().includes(needle));
  }, [lists, schemaFilter]);
  return (
    <aside className="workbench-side" aria-label="Schema">
      <h2>Schema</h2>
      <input
        className="studio-input"
        type="search"
        placeholder="Filter tables, columns, fragments"
        value={schemaFilter}
        onChange={(event) => setSchemaFilter(event.target.value)}
        aria-label="Filter tables, columns and fragments"
      />
      <div className="schema-list">
        {visibleTables.map((table) => (
          <details
            key={`${table.schema}.${table.name}`}
            open={Boolean(schemaFilter.trim())}
          >
            <summary>
              <button
                type="button"
                className="schema-name"
                onClick={() => onInsert(table.schema === 'public' ? table.name : `${table.schema}.${table.name}`)}
                title="Insert at cursor"
              >
                {table.name}
              </button>
              {table.kind === 'view' && <small>view</small>}
            </summary>
            {table.schema !== 'public' && <p className="schema-description">{table.schema}</p>}
            {table.description && <p className="schema-description">{table.description}</p>}
            <ul>
              {table.columns.map((column) => (
                <li key={column.name}>
                  <div><button
                    type="button"
                    onClick={() => onInsert(column.name)}
                    title="Insert at cursor"
                  >
                    {column.name}
                  </button>
                  <small className="schema-type">{column.type}</small>
                  {column.description && <p className="schema-description">{column.description}</p>}</div>
                </li>
              ))}
            </ul>
          </details>
        ))}
        {status === 'loading' && <p className="studio-muted">Loading the schema…</p>}
        {status === 'error' && <p className="studio-muted">Could not load the schema for this data source.</p>}
        {status === 'ready' && !visibleTables.length && <p className="studio-muted">{schemaFilter ? 'No matching tables or columns.' : 'No readable tables or views.'}</p>}
      </div>
      <details
        className="side-section"
        open={filtering || fragments.length <= 8}
      >
        <summary>
          <h2>Fragments</h2>
          <span className="count">{visibleFragments.length}</span>
          <HelpTip topic="fragments" />
        </summary>
        <ul className="fragment-list">
          {visibleFragments.map((fragment) => {
            const call = fragment.arguments?.length
              ? `{{> ${fragment.slug}(${fragment.arguments.join(', ')})}}`
              : `{{> ${fragment.slug}}}`;
            return (
              <li key={fragment.slug}>
                <button
                  type="button"
                  onClick={() => onInsert(call)}
                  title={`${call}\n${fragment.title}${fragment.expression ? ' — a value: use it where an expression goes' : ' — a table: use it after FROM or JOIN'}`}
                >
                  {fragment.expression && (
                    <span className="fragment-kind" aria-label="A value">
                      ƒ
                    </span>
                  )}
                  <span className="fragment-name">{fragment.slug}</span>
                  {fragment.arguments?.length ? (
                    <span className="fragment-args">
                      ({fragment.arguments.join(', ')})
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
          {!fragments.length && (
            <li className="studio-muted">
              None yet. Save a query as a fragment to reuse it.
            </li>
          )}
          {Boolean(fragments.length) && !visibleFragments.length && (
            <li className="studio-muted">No matching fragments.</li>
          )}
        </ul>
      </details>
      <details className="side-section" open={filtering}>
        <summary>
          <h2>Built in and lists</h2>
          <span className="count">{lists.length + 1}</span>
        </summary>
        <ul className="fragment-list">
          <li>
            <button
              type="button"
              title="The id of the data source the run reads"
              onClick={() => onInsert('{{source}}')}
            >
              {'{{source}}'}
            </button>
          </li>
          {visibleLists.map((list) => (
            <li key={list.name}>
              <span className="list-name" title={`A list of ${list.type}, kept under Settings → Lists`}>
                {list.name}
              </span>
              <span className="list-parts">
                <button
                  type="button"
                  title={`{{list:${list.name}:values}}: an array of ${list.type}`}
                  onClick={() => onInsert(`{{list:${list.name}:values}}`)}
                >
                  values
                </button>
                <button
                  type="button"
                  title={`{{list:${list.name}:names}}: the labels of the entries, aligned with the values`}
                  onClick={() => onInsert(`{{list:${list.name}:names}}`)}
                >
                  names
                </button>
              </span>
            </li>
          ))}
          {!lists.length && (
            <li className="studio-muted">
              No lists yet. Keep values a query reads under Settings → Lists.
            </li>
          )}
        </ul>
      </details>
    </aside>
  );
}
