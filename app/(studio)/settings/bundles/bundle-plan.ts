import { diffLines, type DiffLine } from '../../diff';

/** What importing a bundle would do, as the preview route answers it. */
export type PlanItem = {
  kind: 'list' | 'query' | 'fragment' | 'chart' | 'dashboard';
  name: string;
  title: string;
  action:
    | 'create'
    | 'update'
    | 'replace'
    | 'restore'
    | 'unchanged'
    | 'archive'
    | 'keep';
  from?: string | null;
  reason?: string;
  sql?: { before: string | null; after: string };
  refreshSeconds?: number | null;
  runsSql?: boolean;
  changes?: Array<{ field: string; before: string; after: string }>;
  localEdit?: boolean;
  /** With `localEdit`: the bundle has not changed the item since. */
  onlyHere?: boolean;
};

export type Plan = {
  name: string;
  title: string;
  description: string;
  items: PlanItem[];
  conflicts: number;
  digest: string;
  sourceChanged?: { before: string; after: string };
  /** The bundle's dashboards here that the file lacks: kept unless asked. */
  otherDashboards?: { count: number; items: PlanItem[] };
};

/** What the import does, with those dashboards archived or left. */
export function itemsOf(plan: Plan, archiveDashboards: boolean): PlanItem[] {
  if (!archiveDashboards || !plan.otherDashboards) return plan.items;
  return [
    ...plan.items.filter(
      (item) => item.action !== 'archive' && item.action !== 'keep',
    ),
    ...plan.otherDashboards.items,
  ];
}

export const itemKey = (item: PlanItem) => `${item.kind}:${item.name}`;

/**
 * Whether both sides changed an item, here and in the bundle, or it was made
 * by something else. One edited only here is no conflict: it can just stay.
 */
export const isConflict = (item: PlanItem): boolean =>
  (item.localEdit === true && !item.onlyHere) || item.action === 'replace';

/** `3600` → "every hour", for a query's refresh schedule. */
export function every(seconds: number | null | undefined): string {
  if (!seconds) return 'not scheduled';
  if (seconds % 86_400 === 0)
    return seconds === 86_400 ? 'every day' : `every ${seconds / 86_400} days`;
  if (seconds % 3_600 === 0)
    return seconds === 3_600 ? 'every hour' : `every ${seconds / 3_600} hours`;
  if (seconds % 60 === 0)
    return seconds === 60 ? 'every minute' : `every ${seconds / 60} minutes`;
  return `every ${seconds} s`;
}

const FIELDS: Record<string, string> = {
  refreshSeconds: 'Refresh',
  timeoutSeconds: 'Time limit',
  rowLimit: 'Row limit',
  networks: 'Data sources',
  combine: 'Over several sources',
  tiles: 'Number of tiles',
};

/** `config.sort` → "Sort": a field as the page calls it. */
export function fieldLabel(field: string): string {
  const name = field.replace(/^config\./, '');
  return FIELDS[name] ?? name.charAt(0).toUpperCase() + name.slice(1);
}

export type Field = { label: string; before: string; after: string };

/**
 * The fields to show for an item. A SQL chart's SQL is a field of its config
 * as well: it is left out, as its lines are shown on their own.
 */
export function fieldsOf(item: PlanItem): Field[] {
  return (item.changes ?? [])
    .filter((change) => !(item.sql && change.field === 'config.sql'))
    .map(({ field, before, after }) => {
      const value = (text: string) => {
        if (field === 'refreshSeconds') return every(Number(text) || null);
        return text === 'null' || text === '' ? 'none' : text;
      };
      return {
        label: fieldLabel(field),
        before: value(before),
        after: value(after),
      };
    });
}

/** Whether the item brings SQL that is not already here. */
export const changesSql = (item: PlanItem): boolean =>
  item.sql !== undefined && item.sql.before !== item.sql.after;

export type Summary = {
  /** Lines of SQL that come and go, for an item that is already here. */
  lines?: { added: number; removed: number };
  text: string;
};

/** What an item's row says before it is opened: "+6 −2 · Refresh". */
export function summaryOf(item: PlanItem): Summary {
  if (item.reason) return { text: item.reason };
  if (item.action === 'archive') return { text: '' };
  let lines: Summary['lines'];
  const parts: string[] = [];
  if (item.sql && changesSql(item)) {
    if (item.sql.before === null)
      parts.push(`${item.sql.after.split('\n').length} lines of SQL`);
    else {
      const diff = diffLines(item.sql.before, item.sql.after);
      const count = (kind: DiffLine['kind']) =>
        diff.filter((line) => line.kind === kind).length;
      lines = { added: count('added'), removed: count('removed') };
    }
  }
  if (item.action === 'create') {
    if (item.kind === 'query') parts.push(every(item.refreshSeconds));
  } else {
    const fields = fieldsOf(item);
    parts.push(
      ...(fields.length > 3
        ? [`${fields.length} settings`]
        : fields.map((field) => field.label)),
    );
  }
  return { ...(lines ? { lines } : {}), text: parts.join(' · ') };
}

/** A line of a diff with its number on each side it is on. */
export type NumberedLine = DiffLine & {
  before: number | null;
  after: number | null;
  /** For a line changed into another: its words, and which of them differ. */
  words?: DiffLine[];
};

/** How much of a line must stay for its changed words to be worth marking. */
const ALIKE = 0.4;

/**
 * The lines of a diff, numbered as on each side, those that go before those
 * that come in every change, and the words that differ marked when a line
 * became another.
 */
export function numberedDiff(before: string, after: string): NumberedLine[] {
  const out: NumberedLine[] = [];
  let left = 0;
  let right = 0;
  let removed: NumberedLine[] = [];
  let added: NumberedLine[] = [];
  const flush = () => {
    if (removed.length === added.length)
      removed.forEach((line, at) => {
        const words = wordDiff(line.text, added[at].text);
        const same = words
          .filter((run) => run.kind === 'same')
          .reduce((sum, run) => sum + run.text.trim().length, 0);
        const longest = Math.max(line.text.length, added[at].text.length);
        if (same < longest * ALIKE) return;
        line.words = words.filter((run) => run.kind !== 'added');
        added[at].words = words.filter((run) => run.kind !== 'removed');
      });
    out.push(...removed, ...added);
    removed = [];
    added = [];
  };
  for (const line of diffLines(before, after)) {
    if (line.kind === 'removed')
      removed.push({ ...line, before: (left += 1), after: null });
    else if (line.kind === 'added')
      added.push({ ...line, before: null, after: (right += 1) });
    else {
      flush();
      out.push({ ...line, before: (left += 1), after: (right += 1) });
    }
  }
  flush();
  return out;
}

export type Hunk<Line> = { kind: 'lines' | 'gap'; lines: Line[] };

/** A diff with the lines far from any change set apart, to be folded. */
export function hunksOf<Line extends DiffLine>(
  lines: Line[],
  context = 3,
): Array<Hunk<Line>> {
  const near = new Uint8Array(lines.length);
  lines.forEach((line, at) => {
    if (line.kind === 'same') return;
    near.fill(1, Math.max(0, at - context), at + context + 1);
  });
  const hunks: Array<Hunk<Line>> = [];
  lines.forEach((line, at) => {
    const kind = near[at] ? 'lines' : 'gap';
    const last = hunks.at(-1);
    if (last?.kind === kind) last.lines.push(line);
    else hunks.push({ kind, lines: [line] });
  });
  return hunks;
}

/** A text's change word by word, as runs of words that stay, go or come. */
function wordDiff(before: string, after: string): DiffLine[] {
  // Diffed a word a line, so a line break is stood in for while it is.
  const words = (text: string) =>
    (text.replaceAll('\n', ' ').match(/\s+|[\w.-]+|[^\w\s]/g) ?? []).join('\n');
  const runs: DiffLine[] = [];
  for (const { kind, text } of diffLines(words(before), words(after))) {
    const last = runs.at(-1);
    if (last?.kind === kind) last.text += text;
    else runs.push({ kind, text });
  }
  return runs;
}

/** Unchanged text longer than this is cut in the middle of a word diff. */
const KEPT = 60;

/**
 * A value's change within its text, word by word: for a sentence or a piece
 * of configuration, where two whole values side by side hide what differs.
 */
export function wordsOf(before: string, after: string): DiffLine[] {
  const runs = wordDiff(before, after);
  return runs.map((run, at) => {
    if (run.kind !== 'same' || run.text.length <= KEPT) return run;
    const head = at === 0 ? '' : run.text.slice(0, KEPT / 2);
    const tail = at === runs.length - 1 ? '' : run.text.slice(-KEPT / 2);
    return { kind: 'same', text: `${head}…${tail}` };
  });
}
