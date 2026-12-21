/**
 * Runs a due check over each item on its own: one that throws is logged with
 * its label and skipped, and the others still contribute their jobs. Without
 * it a single bad query would stop every scheduled refresh on every tick.
 */
export async function collectDue<Item, Job>(
  items: Item[],
  label: (item: Item) => string,
  check: (item: Item) => Promise<Job[]>,
): Promise<Job[]> {
  const jobs: Job[] = [];
  for (const item of items) {
    try {
      jobs.push(...(await check(item)));
    } catch (error) {
      console.error(
        `Scheduler skips ${label(item)}:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  return jobs;
}
