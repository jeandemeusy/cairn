import { asText } from '@/lib/viz/text';

import type { Preview } from '../api';

/** A plan, as Postgres writes it: one block per data source. */
export function QueryPlan({
  preview,
  analyze,
  selection,
}: {
  preview: Preview;
  analyze: boolean;
  selection: boolean;
}) {
  const stacked = preview.columns[0]?.name === 'network';
  const blocks = new Map<string, string[]>();
  for (const row of preview.rows) {
    const key = stacked ? asText(row[0]) : '';
    const text = asText(row[stacked ? 1 : 0] ?? '');
    blocks.set(key, [...(blocks.get(key) ?? []), text]);
  }
  return (
    <div className="query-plan">
      <p className="studio-muted">
        {analyze
          ? 'The plan, with what each step took when the query ran.'
          : 'How the database would run the query; nothing was run.'}{' '}
        Read it from the most indented line outwards.
        {selection && ' Of the selection only.'}
      </p>
      {[...blocks].map(([network, lines]) => (
        <section key={network}>
          {network && <h4>{network}</h4>}
          <pre>{lines.join('\n')}</pre>
        </section>
      ))}
      {preview.networks
        .filter((entry) => entry.error)
        .map((entry) => (
          <p key={entry.id} className="studio-error">
            {entry.id}: {entry.error}
          </p>
        ))}
    </div>
  );
}
