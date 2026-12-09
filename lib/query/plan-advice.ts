/**
 * Reads a PostgreSQL `EXPLAIN (FORMAT JSON)` plan and says, in plain words,
 * what is likely to make the query slow and what to try. Pure, so the route
 * and the tests share it. Everything here comes from the planner's estimates,
 * never from running the query, and is worded as such.
 */

/** Estimated rows from which a scan, a join or a result counts as large. */
export const LARGE_ROWS = 100_000;
/** Estimated bytes (rows x width) a sort or hash holds above which it likely spills. */
export const SPILL_BYTES = 16 * 1024 * 1024;
/** Cost below which a scan is too cheap to be worth a remark. */
export const NOTABLE_COST = 1_000;

export type PlanNode = {
  type: string;
  relation: string | null;
  totalCost: number;
  /** The node's own share of the cost, without its children. */
  ownCost: number;
  rows: number;
  width: number;
  filter: string | null;
  children: PlanNode[];
};

export type NodeSummary = {
  type: string;
  relation: string | null;
  ownCost: number;
  totalCost: number;
  rows: number;
};

export type Finding = {
  kind:
    | 'seq-scan'
    | 'nested-loop'
    | 'spill'
    | 'no-limit'
    | 'repeated-scan'
    | 'non-sargable';
  /** What the plan shows. */
  problem: string;
  /** What to try. */
  fix: string;
};

export type PlanAdvice = {
  totalCost: number;
  rows: number;
  /** The nodes that account for most of the cost, biggest first. */
  expensive: NodeSummary[];
  findings: Finding[];
};

type Raw = Record<string, unknown>;

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function toNode(raw: Raw): PlanNode {
  const plans = Array.isArray(raw.Plans) ? (raw.Plans as Raw[]) : [];
  const children = plans
    .filter((plan) => plan && typeof plan === 'object')
    .map(toNode);
  const totalCost = num(raw['Total Cost']);
  const below = children.reduce((sum, child) => sum + child.totalCost, 0);
  return {
    type: text(raw['Node Type']) ?? 'Unknown',
    relation: text(raw['Relation Name']),
    totalCost,
    ownCost: Math.max(0, totalCost - below),
    rows: num(raw['Plan Rows']),
    width: num(raw['Plan Width']),
    filter: text(raw['Filter']),
    children,
  };
}

/** The root node of what EXPLAIN returned: the parsed array, or its text. */
export function parsePlan(input: unknown): PlanNode | null {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const first = Array.isArray(value) ? value[0] : value;
  const plan =
    first && typeof first === 'object' ? (first as Raw).Plan : undefined;
  return plan && typeof plan === 'object' ? toNode(plan as Raw) : null;
}

function walk(node: PlanNode, visit: (node: PlanNode) => void): void {
  visit(node);
  for (const child of node.children) walk(child, visit);
}

const SCANS = new Set([
  'Seq Scan',
  'Index Scan',
  'Index Only Scan',
  'Bitmap Heap Scan',
]);

const SORTS = new Set(['Sort', 'Incremental Sort', 'Hash', 'HashAggregate']);

/** Words that precede a parenthesis in a filter without being a function call. */
const NOT_FUNCTIONS = new Set([
  'any',
  'all',
  'array',
  'row',
  'in',
  'and',
  'or',
  'not',
]);

/** The first function applied in a filter, `lower` in `lower((name)::text) = 'a'`. */
function functionIn(filter: string): string | null {
  for (const match of filter.matchAll(/\b([a-z_][a-z0-9_]*)\s*\(/gi)) {
    const name = match[1].toLowerCase();
    if (!NOT_FUNCTIONS.has(name)) return name;
  }
  return null;
}

function count(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} million`;
  if (value >= 1_000) return `${Math.round(value / 1_000)} thousand`;
  return String(Math.round(value));
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

const of = (node: PlanNode) => (node.relation ? ` on ${node.relation}` : '');

export function adviseOnPlan(input: unknown): PlanAdvice | null {
  const root = parsePlan(input);
  if (!root) return null;

  const nodes: PlanNode[] = [];
  walk(root, (node) => nodes.push(node));

  const expensive = [...nodes]
    .sort((a, b) => b.ownCost - a.ownCost)
    .slice(0, 3)
    .map(({ type, relation, ownCost, totalCost, rows }) => ({
      type,
      relation,
      ownCost,
      totalCost,
      rows,
    }));

  const findings: Finding[] = [];
  const seen = new Set<string>();
  const add = (key: string, finding: Finding) => {
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(finding);
  };

  for (const node of nodes) {
    const sequential = node.type === 'Seq Scan';
    if (sequential && node.filter && node.relation) {
      // The estimate is of rows kept, so a selective filter over a huge table
      // reads as small: a high cost stands in for that.
      if (node.rows >= LARGE_ROWS || node.totalCost >= LARGE_ROWS) {
        add(`seq:${node.relation}`, {
          kind: 'seq-scan',
          problem: `Reads all of ${node.relation} (an estimated ${count(node.rows)} rows kept) and filters afterwards.`,
          fix: 'Narrow the WHERE on an indexed column, such as a block range or a time window, or read a stored fragment that already holds the rows needed.',
        });
      }
    }

    if (sequential && node.filter && node.totalCost >= NOTABLE_COST) {
      const name = functionIn(node.filter);
      if (name) {
        add(`sarg:${node.relation}:${name}`, {
          kind: 'non-sargable',
          problem: `The filter${of(node)} applies ${name}() to a column, so an index on that column cannot be used.`,
          fix: `Compare the bare column instead, for example a range on a timestamp rather than ${name}() of it, or index the expression.`,
        });
      }
    }

    if (node.type === 'Nested Loop') {
      const outer = node.children[0]?.rows ?? 0;
      const big = Math.max(node.rows, outer);
      if (big >= LARGE_ROWS) {
        add(`loop:${node.totalCost}`, {
          kind: 'nested-loop',
          problem: `A nested loop is estimated to handle ${count(big)} rows, repeating its inner side for each of them.`,
          fix: 'Filter both sides before joining, join on indexed columns, or aggregate one side first in a CTE so the join sees fewer rows.',
        });
      }
    }

    if (SORTS.has(node.type) && node.rows * node.width >= SPILL_BYTES) {
      add(`spill:${node.type}:${node.relation ?? node.totalCost}`, {
        kind: 'spill',
        problem: `A ${node.type.toLowerCase()} is estimated at ${megabytes(node.rows * node.width)} (${count(node.rows)} rows of ${node.width} bytes), likely more than fits in memory, so it spills to disk.`,
        fix: 'Select only the columns needed, filter or aggregate before sorting, or add a LIMIT.',
      });
    }
  }

  if (root.rows >= LARGE_ROWS && !nodes.some((node) => node.type === 'Limit')) {
    add('no-limit', {
      kind: 'no-limit',
      problem: `The query is estimated to return ${count(root.rows)} rows and has no LIMIT.`,
      fix: 'Add a LIMIT, or aggregate in SQL so fewer rows come back.',
    });
  }

  const scans = new Map<string, PlanNode[]>();
  for (const node of nodes) {
    if (!node.relation || !SCANS.has(node.type)) continue;
    scans.set(node.relation, [...(scans.get(node.relation) ?? []), node]);
  }
  for (const [relation, group] of scans) {
    const cost = group.reduce((sum, node) => sum + node.totalCost, 0);
    if (group.length >= 2 && cost >= NOTABLE_COST) {
      add(`repeat:${relation}`, {
        kind: 'repeated-scan',
        problem: `${relation} is scanned ${group.length} times in the same query.`,
        fix: `Read it once in a CTE (WITH rows AS MATERIALIZED (SELECT ... FROM ${relation} ...)) and use that in each place.`,
      });
    }
  }

  return { totalCost: root.totalCost, rows: root.rows, expensive, findings };
}
