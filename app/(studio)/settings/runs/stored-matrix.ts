/**
 * The stored data list as a grid: one row per query or fragment and one column
 * per data source, instead of a row for each of the two together.
 */

export type StoredEntry = {
  id: string;
  slug: string;
  title: string;
  kind: 'query' | 'fragment';
  network: string;
  parameters?: Record<string, unknown>;
  status: 'ready' | 'pending' | 'failed';
  rowCount: number | null;
  builtAt: string | null;
  refresh: 'full' | 'incremental' | null;
  lastError: string | null;
};

export type SourceColumn = {
  id: string;
  /** False for a source with stored rows that is no longer configured. */
  configured: boolean;
};

export type StoredGroup = {
  slug: string;
  title: string;
  kind: 'query' | 'fragment';
  /** Entries by data source; a query stored for several parameter values has several. */
  cells: Map<string, StoredEntry[]>;
  failed: number;
};

const KIND_ORDER = { query: 0, fragment: 1 } as const;

/** The configured sources first, in their order, then any other with stored rows. */
export function sourceColumns(
  entries: StoredEntry[],
  configured: string[],
): SourceColumn[] {
  const known = new Set(configured);
  const stray = [
    ...new Set(
      entries
        .map((entry) => entry.network)
        .filter((network) => !known.has(network)),
    ),
  ].sort();
  return [
    ...configured.map((id) => ({ id, configured: true })),
    ...stray.map((id) => ({ id, configured: false })),
  ];
}

/** Groups with a failed result first, then queries before fragments, by title. */
export function groupStored(entries: StoredEntry[]): StoredGroup[] {
  const groups = new Map<string, StoredGroup>();
  for (const entry of entries) {
    let group = groups.get(entry.slug);
    if (!group) {
      group = {
        slug: entry.slug,
        title: entry.title,
        kind: entry.kind,
        cells: new Map(),
        failed: 0,
      };
      groups.set(entry.slug, group);
    }
    const cell = group.cells.get(entry.network) ?? [];
    cell.push(entry);
    group.cells.set(entry.network, cell);
    if (entry.lastError) group.failed += 1;
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(b.failed > 0) - Number(a.failed > 0) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.title.localeCompare(b.title),
  );
}

/** What a filter box and the failed-only switch leave of the groups. */
export function filterGroups(
  groups: StoredGroup[],
  options: { text: string; failedOnly: boolean },
): StoredGroup[] {
  const text = options.text.trim().toLowerCase();
  return groups.filter(
    (group) =>
      (!options.failedOnly || group.failed > 0) &&
      (!text ||
        group.title.toLowerCase().includes(text) ||
        group.slug.toLowerCase().includes(text)),
  );
}

/** The newest stored entry of a cell, which is the one shown. */
export function newest(entries: StoredEntry[]): StoredEntry {
  return entries.reduce((best, entry) =>
    Date.parse(entry.builtAt ?? '') > Date.parse(best.builtAt ?? '')
      ? entry
      : best,
  );
}

/** What the Query health page says about the stored data in one line. */
export function summarize(entries: StoredEntry[]): {
  results: number;
  queries: number;
  failed: number;
} {
  return {
    results: entries.length,
    queries: new Set(entries.map((entry) => entry.slug)).size,
    failed: entries.filter((entry) => entry.lastError).length,
  };
}
