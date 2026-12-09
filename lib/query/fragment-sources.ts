/**
 * The sources a fragment is stored on: those where a query that reads it runs.
 *
 * A stored fragment is only read by the queries over it, and those read it on
 * the source they run on. A fragment stored anywhere else is never read, so on
 * a deployment with several sources most of its tables hold nothing. A
 * fragment no query reads has no entry, and keeps every source, as before.
 */

/** What one query reads and where it runs. */
export type FragmentReader = {
  /** Every fragment it inlines, directly or through another. */
  fragments: string[];
  /** The sources it runs on. */
  sources: string[];
};

/** The union of the sources of every query reading each fragment. */
export function sourcesByFragment(
  readers: FragmentReader[],
): Map<string, string[]> {
  const union = new Map<string, Set<string>>();
  for (const reader of readers) {
    for (const slug of reader.fragments) {
      const sources = union.get(slug) ?? new Set<string>();
      reader.sources.forEach((id) => sources.add(id));
      union.set(slug, sources);
    }
  }
  return new Map([...union].map(([slug, ids]) => [slug, [...ids]]));
}

/** Whether a fragment is stored on a source, given the map above. */
export function storedOn(
  map: Map<string, string[]>,
  slug: string,
  source: string,
): boolean {
  const sources = map.get(slug);
  return !sources || sources.includes(source);
}
