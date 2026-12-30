import type { Failing } from './failing';

/** What `/api/v1/runs/health` says of a query, as far as Home reads it. */
export type QueryHealthEntry = {
  slug: string;
  title: string;
  networks: Array<{ id: string; stale: boolean }>;
};

export type AttentionItem = {
  slug: string;
  title: string;
  kind: Failing['kind'];
  state: 'failed' | 'stale';
  sources: string[];
};

/**
 * What an editor should look at, one entry per item however many its sources:
 * what keeps failing first, then stored results the server calls stale.
 */
export function needsAttention(
  failing: ReadonlyArray<Failing>,
  health: ReadonlyArray<QueryHealthEntry>,
): AttentionItem[] {
  const items = new Map<string, AttentionItem>();
  for (const { slug, title, kind, network } of failing) {
    const key = `${kind}:${slug}`;
    const item = items.get(key) ?? {
      slug,
      title,
      kind,
      state: 'failed' as const,
      sources: [],
    };
    item.sources.push(network);
    items.set(key, item);
  }
  for (const { slug, title, networks } of health) {
    const key = `query:${slug}`;
    const sources = networks
      .filter((network) => network.stale)
      .map((network) => network.id);
    if (!sources.length || items.has(key)) continue;
    items.set(key, { slug, title, kind: 'query', state: 'stale', sources });
  }
  return [...items.values()];
}
