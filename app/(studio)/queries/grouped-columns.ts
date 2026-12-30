import { compileBuilder, dimensionName, type Builder } from '@/lib/viz/builder';
import type { Format, Options } from '@/lib/viz/config';

/**
 * A simple table that groups its rows has the columns its sentence says: its
 * groups, its measures, then a share or a rank. What the Columns tab sets for
 * them is kept in step with the sentence here.
 */

/** Those columns, in the order they show; null for any other table. */
export function groupedColumns(builder: Builder): string[] | null {
  if (!builder.measures?.length) return null;
  return compileBuilder('table', builder).options.columns ?? null;
}

const orNone = <T extends object>(record: T): T | undefined =>
  Object.keys(record).length ? record : undefined;

/** The entry with a value, or without it when there is none. */
function withValue<T extends object, K extends keyof T>(
  entry: T,
  key: K,
  value: T[K] | undefined,
): T {
  const next = { ...entry };
  if (value) next[key] = value;
  else delete next[key];
  return next;
}

/**
 * The options once the sentence changes. A column that goes leaves the list,
 * one that comes is shown, one hidden stays hidden. A measure that changes
 * its name keeps its place and what was set for it.
 */
export function followSentence(
  options: Options,
  before: Builder,
  after: Builder,
): Options {
  const was = groupedColumns(before);
  const now = groupedColumns(after);
  // The rows as they are and groups of them share no columns.
  if (!was || !now) {
    if (!was && !now) return options;
    const { columns: _, ...rest } = options;
    return rest;
  }
  const measures = new Map<string, string>();
  const old = before.measures ?? [];
  const next = after.measures ?? [];
  if (old.length === next.length)
    old.forEach(({ as }, at) => {
      if (!now.includes(as) && !was.includes(next[at].as))
        measures.set(as, next[at].as);
    });
  const places = new Map(measures);
  const groups = (before.groups ?? []).map(dimensionName);
  const regrouped = (after.groups ?? []).map(dimensionName);
  if (groups.length === regrouped.length)
    groups.forEach((name, at) => {
      if (!now.includes(name) && !was.includes(regrouped[at]))
        places.set(name, regrouped[at]);
    });

  const out: Options = { ...options };
  const same = (a: string[], b: string[]) => a.join('\n') === b.join('\n');
  // All of them in their own order is what a table shows unasked, so a table
  // saved like that goes on showing all.
  if (options.columns && same(options.columns, was)) delete out.columns;
  else if (options.columns) {
    const renamed = options.columns.map((name) => places.get(name) ?? name);
    const taken = new Set(was.map((name) => places.get(name) ?? name));
    const columns = [
      ...renamed.filter((name) => now.includes(name)),
      ...now.filter((name) => !taken.has(name)),
    ];
    if (columns.length && !same(columns, now)) out.columns = columns;
    else delete out.columns;
  }
  // A saved chart lists the sentence's headers and formats as options too, and
  // one the sentence no longer sets must not come back from there.
  const cleared = new Set(
    old.length === next.length
      ? next
          .filter((measure, at) => old[at].format && !measure.format)
          .map(({ as }) => as)
      : [],
  );
  const moved = <T,>(record: Record<string, T>): Record<string, T> =>
    Object.fromEntries(
      Object.entries(record).map(([name, value]) => [
        measures.get(name) ?? name,
        value,
      ]),
    );
  if (options.labels) out.labels = moved(options.labels);
  if (options.formats) {
    const formats = orNone(
      Object.fromEntries(
        Object.entries(moved(options.formats)).filter(
          ([name]) => !cleared.has(name),
        ),
      ),
    );
    if (formats) out.formats = formats;
    else delete out.formats;
  }
  if (measures.size && options.tableColumns)
    out.tableColumns = Object.fromEntries(
      Object.entries(options.tableColumns).map(([name, display]) => [
        measures.get(name) ?? name,
        display.parts
          ? {
              ...display,
              parts: display.parts.map((part) => measures.get(part) ?? part),
            }
          : display,
      ]),
    );
  return out;
}

/**
 * What the Columns tab changes, put where it is read from: a header or a
 * format of a measure, and the format of a group, belong to the sentence,
 * which would win over the option.
 */
export function splitColumnPatch(
  builder: Builder,
  patch: Partial<Options>,
): { builder: Builder; options: Partial<Options> } {
  const next: Builder = { ...builder };
  const options: Partial<Options> = { ...patch };
  const measured = new Set((builder.measures ?? []).map(({ as }) => as));
  const grouped = new Set((builder.groups ?? []).map(dimensionName));
  const without = <T,>(record: Record<string, T>, names: Set<string>[]) =>
    orNone(
      Object.fromEntries(
        Object.entries(record).filter(
          ([name]) => !names.some((set) => set.has(name)),
        ),
      ) as Record<string, T>,
    );
  if ('labels' in patch) {
    const labels = patch.labels ?? {};
    next.measures = next.measures?.map((measure) =>
      withValue(measure, 'label', labels[measure.as]),
    );
    options.labels = without(labels, [measured]);
  }
  if ('formats' in patch) {
    const formats: Record<string, Format> = patch.formats ?? {};
    next.measures = next.measures?.map((measure) =>
      withValue(measure, 'format', formats[measure.as]),
    );
    next.groups = next.groups?.map((group) =>
      withValue(group, 'format', formats[dimensionName(group)]),
    );
    options.formats = without(formats, [measured, grouped]);
  }
  return { builder: next, options };
}
