import type { QuerySummary, SchemaTable } from '../api';
import type { Completion } from '../sql-editor';
import { FUNCTIONS, KEYWORDS } from '../sql-highlight';
import type { Draft } from './workbench-draft';

/** What the SQL editor offers to complete: keywords, functions, placeholders, fragments and the schema. */
export function buildCompletions({
  lists,
  parameters,
  slug,
  fragments,
  schema,
}: {
  lists: Array<{ name: string; type: string }>;
  parameters: Draft['parameters'];
  slug: string;
  fragments: QuerySummary[];
  schema: SchemaTable[];
}): Completion[] {
  const items: Completion[] = [
    ...KEYWORDS.map((label) => ({ label, kind: 'keyword' as const })),
    ...FUNCTIONS.map((label) => ({
      label,
      kind: 'function' as const,
      insert: `${label}(|)`,
    })),
    {
      label: 'source',
      kind: 'placeholder',
      detail: 'text: the data source',
      insert: 'source}}',
    },
    ...lists.flatMap((list) => [
      {
        label: `list:${list.name}:values`,
        kind: 'placeholder' as const,
        detail: `${list.type}[]`,
        insert: `list:${list.name}:values}}`,
      },
      {
        label: `list:${list.name}:names`,
        kind: 'placeholder' as const,
        detail: 'text[]: list labels',
        insert: `list:${list.name}:names}}`,
      },
    ]),
    ...parameters.map((parameter) => ({
      label: parameter.name,
      kind: 'placeholder' as const,
      detail: parameter.type,
      insert: `${parameter.name}}}`,
    })),
    ...fragments
      .filter((fragment) => fragment.slug !== slug)
      .map((fragment) => ({
        label: `> ${fragment.slug}`,
        kind: 'fragment' as const,
        detail: fragment.expression ? 'fragment · value' : 'fragment',
        insert: fragment.arguments?.length
          ? `> ${fragment.slug}(|${fragment.arguments.join(', ')})}}`
          : `> ${fragment.slug}}}`,
      })),
  ];
  for (const table of schema) {
    items.push({ label: table.name, kind: 'table', detail: table.kind });
  }
  const seen = new Set<string>();
  for (const table of schema) {
    for (const column of table.columns) {
      if (seen.has(column.name)) continue;
      seen.add(column.name);
      items.push({ label: column.name, kind: 'column', detail: column.type });
    }
  }
  return items;
}
