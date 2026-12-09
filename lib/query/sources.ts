/**
 * Which data sources a query may run on, from the list an editor gave it.
 *
 * A query without a list runs wherever its dashboards offer it. With one, the
 * list is authoritative. Names that are not configured here (a demo or a
 * development setup, a bundle written for another deployment) are ignored, and
 * a list naming none of the configured sources does not apply, so a query is
 * never left with nowhere to run.
 */

/** The configured sources a query's list allows; every one without a list. */
export function allowedSources(
  restriction: string[] | null | undefined,
  configured: string[],
): string[] {
  if (!restriction?.length) return configured;
  const allowed = configured.filter((id) => restriction.includes(id));
  return allowed.length ? allowed : configured;
}

/** Whether the list says anything about the sources configured here. */
export function restricts(
  restriction: string[] | null | undefined,
  configured: string[],
): boolean {
  return Boolean(
    restriction?.length && configured.some((id) => restriction.includes(id)),
  );
}

/**
 * The targets a query may be read on: those on its list. Empty when a viewer
 * asked for a source it is not allowed on, which callers report.
 */
export function restrictTargets<T extends { id: string }>(
  targets: T[],
  restriction: string[] | null | undefined,
  configured: string[],
): T[] {
  if (!restricts(restriction, configured)) return targets;
  return targets.filter((target) => restriction!.includes(target.id));
}
