'use client';

import { useMemo, useRef } from 'react';
import { WandSparkles } from 'lucide-react';

import { sqlRanges } from '@/lib/viz/placeholders';
import { fieldsOf, rowSteps } from '@/lib/viz/to-sql';

import {
  SqlEditor,
  fitEditorHeight,
  type Completion,
  type SqlEditorHandle,
} from '../sql-editor';
import { formatSql } from '../sql-format';
import { FUNCTIONS, KEYWORDS } from '../sql-highlight';
import { RowsFields, Section } from './chart-builder';
import type { ScopeColumn } from './columns';
import { START_SQL, type Draft } from './visualization-config';

/**
 * The advanced chart editor: SQL over the stored result, after the same
 * filters and window the simple form has. The window stays a field because a
 * dashboard's range may be `7d`, `all` or two dates, which SQL would have to
 * spell out case by case.
 */
export function AdvancedForm({
  draft,
  columns,
  variables,
  slug,
  network,
  onChange,
  onSave,
  children,
}: {
  draft: Draft;
  /** The stored result's columns. */
  columns: ScopeColumn[];
  /** Dashboard variables to offer, by name. */
  variables: string[];
  slug: string;
  network: string;
  onChange: (patch: Partial<Draft>) => void;
  onSave: () => void;
  /** What follows the SQL: which of its columns go where. */
  children: React.ReactNode;
}) {
  const editor = useRef<SqlEditorHandle>(null);
  const names = variables.join(' ');
  const completions = useMemo<Completion[]>(() => {
    const list = [...new Set(['range', ...names.split(' ').filter(Boolean)])];
    return [
      { label: 'result', detail: 'the rows above', insert: 'result}}' },
      ...list.map((name) => ({
        label: name,
        detail: 'dashboard variable, as text',
        insert: `${name}}}`,
      })),
      ...[...new Set(['range', ...sqlRanges(draft.sql)])].flatMap((name) =>
        [
          { part: 'unit', detail: "'day' or 'week', by range" },
          { part: 'first_day', detail: 'date: the range starts' },
          { part: 'last_day', detail: 'date: the range ends' },
          { part: 'start', detail: 'time: the range starts' },
          { part: 'end', detail: 'time: the range ends, now at the latest' },
        ].map(({ part, detail }) => ({
          label: `${name}.${part}`,
          detail,
          insert: `${name}.${part}}}`,
        })),
      ),
    ]
      .map((item): Completion => ({ ...item, kind: 'placeholder' }))
      .concat(
        columns.map((column) => ({
          label: column.name,
          kind: 'column',
          detail: column.type,
        })),
        FUNCTIONS.map((label) => ({
          label,
          kind: 'function',
          insert: `${label}(|)`,
        })),
        KEYWORDS.map((label) => ({ label, kind: 'keyword' })),
      );
  }, [columns, draft.sql, names]);

  if (draft.stored?.problem)
    return (
      <output className="viz-switch">
        <span>
          This chart cannot be written as SQL that draws the same thing:{' '}
          {draft.stored.problem}. It keeps drawing as it was saved, and its
          other settings can still change.
        </span>
        <button
          type="button"
          className="studio-button"
          onClick={() =>
            onChange({ stored: undefined, steps: [], sql: START_SQL })
          }
        >
          Start over in SQL
        </button>
      </output>
    );

  const fields = fieldsOf(draft.steps);
  const format = () => editor.current?.replace(formatSql(draft.sql).trimEnd());
  return (
    <div className="builder">
      <RowsFields
        {...fields}
        columns={columns}
        slug={slug}
        network={network}
        since={false}
        onChange={(patch) =>
          onChange({ steps: rowSteps({ ...fields, ...patch }, draft.steps) })
        }
      />
      <Section
        title="SQL"
        action={
          <button
            type="button"
            className="studio-link"
            title="Format the SQL (Shift+Alt+F)"
            onClick={format}
          >
            <WandSparkles size={13} aria-hidden="true" /> Format
          </button>
        }
      >
        <SqlEditor
          ref={editor}
          label="Chart SQL"
          value={draft.sql}
          onChange={(sql) => onChange({ sql })}
          onSave={onSave}
          onFormat={format}
          completions={completions}
          height={fitEditorHeight(draft.sql, 160, 420)}
        />
        <p className="builder-note">
          <code>{'{{result}}'}</code> is the rows above;{' '}
          <code>{'{{name}}'}</code> is a dashboard variable, as text. Type{' '}
          <code>{'{{'}</code> to see them all.
        </p>
      </Section>
      {children}
    </div>
  );
}
