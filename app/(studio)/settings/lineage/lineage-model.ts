import type { Lineage, LineageKind, LineageNode } from '../../api';

/**
 * The questions the lineage page answers, asked of the graph: what is right
 * before and after an item, where that starts and ends, and what is shared or
 * used by nothing.
 */

export const KINDS: LineageKind[] = [
  'table',
  'fragment',
  'query',
  'chart',
  'dashboard',
];

export type Graph = {
  nodes: LineageNode[];
  byId: Map<string, LineageNode>;
  parents: Map<string, LineageNode[]>;
  children: Map<string, LineageNode[]>;
};

const byLabel = (a: LineageNode, b: LineageNode) =>
  KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
  a.label.localeCompare(b.label);

export function graphOf(lineage: Lineage): Graph {
  const byId = new Map(lineage.nodes.map((node) => [node.id, node]));
  const parents = new Map<string, LineageNode[]>();
  const children = new Map<string, LineageNode[]>();
  const push = (
    map: Map<string, LineageNode[]>,
    key: string,
    node: LineageNode,
  ) => {
    const list = map.get(key);
    if (list) list.push(node);
    else map.set(key, [node]);
  };
  for (const { from, to } of lineage.edges) {
    const source = byId.get(from);
    const target = byId.get(to);
    if (!source || !target) continue;
    push(parents, to, source);
    push(children, from, target);
  }
  for (const list of [...parents.values(), ...children.values()])
    list.sort(byLabel);
  return { nodes: lineage.nodes, byId, parents, children };
}

/** Everything reachable from `start` along `next`, `start` left out. */
export function reach(
  start: string,
  next: Map<string, LineageNode[]>,
): LineageNode[] {
  const seen = new Set([start]);
  const out: LineageNode[] = [];
  const queue = [start];
  while (queue.length) {
    for (const node of next.get(queue.pop()!) ?? []) {
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      out.push(node);
      queue.push(node.id);
    }
  }
  return out.sort(byLabel);
}

/** A neighbour of the item, with the charts that link the two. */
export type Entry = {
  node: LineageNode;
  charts: LineageNode[];
  /** The query lists the choices of one of the dashboard's filters. */
  filter?: boolean;
};

export type Around = {
  /** Tables it reads through something else. */
  tables: LineageNode[];
  /** What it reads itself. */
  inputs: Entry[];
  /** Built-in fragments it calls: plumbing, not where its figures come from. */
  helpers: LineageNode[];
  /** What reads it. */
  users: Entry[];
  /** Dashboards it ends up on through something else. */
  dashboards: LineageNode[];
  /** Everything that changes with it. */
  affected: { charts: number; dashboards: number };
};

/**
 * One item and its surroundings. A chart belongs to one query, so between a
 * query and a dashboard it is a detail of the link, not a step of its own.
 */
export function around(graph: Graph, id: string): Around {
  const item = graph.byId.get(id)!;
  const entries = () => {
    const map = new Map<string, Entry>();
    return {
      map,
      of(node: LineageNode): Entry {
        const entry = map.get(node.id) ?? { node, charts: [] };
        map.set(node.id, entry);
        return entry;
      },
    };
  };

  const inputs = entries();
  const helpers: LineageNode[] = [];
  for (const parent of graph.parents.get(id) ?? []) {
    if (parent.builtin) helpers.push(parent);
    else if (item.kind === 'dashboard') {
      if (parent.kind === 'chart')
        for (const query of graph.parents.get(parent.id) ?? [])
          inputs.of(query).charts.push(parent);
      else inputs.of(parent).filter = true;
    } else inputs.of(parent);
  }

  const users = entries();
  for (const child of graph.children.get(id) ?? []) {
    const shownOn =
      child.kind === 'chart' ? (graph.children.get(child.id) ?? []) : [];
    if (shownOn.length)
      for (const dashboard of shownOn)
        users.of(dashboard).charts.push(child);
    else if (child.kind === 'dashboard' && item.kind !== 'chart')
      users.of(child).filter = true;
    else users.of(child);
  }

  const listed = ({ map }: { map: Map<string, Entry> }) =>
    [...map.values()].sort((a, b) => byLabel(a.node, b.node));
  const after = reach(id, graph.children);
  return {
    tables: reach(id, graph.parents).filter(
      (node) => node.kind === 'table' && !inputs.map.has(node.id),
    ),
    inputs: listed(inputs),
    helpers,
    users: listed(users),
    dashboards: after.filter(
      (node) => node.kind === 'dashboard' && !users.map.has(node.id),
    ),
    affected: {
      charts: after.filter((node) => node.kind === 'chart').length,
      dashboards: after.filter((node) => node.kind === 'dashboard').length,
    },
  };
}

export type Overview = {
  dashboards: Array<{ node: LineageNode; charts: number; queries: number }>;
  /** Queries and fragments more than one dashboard depends on, most first. */
  shared: Array<{ node: LineageNode; charts: number; dashboards: number }>;
  tables: Array<{ node: LineageNode; readers: number }>;
  unused: LineageNode[];
};

export function overviewOf(graph: Graph): Overview {
  const nodes = [...graph.nodes].sort(byLabel);
  const of = (kind: LineageKind) => nodes.filter((node) => node.kind === kind);
  return {
    dashboards: of('dashboard').map((node) => ({
      node,
      charts: (graph.parents.get(node.id) ?? []).filter(
        (parent) => parent.kind === 'chart',
      ).length,
      queries: around(graph, node.id).inputs.length,
    })),
    shared: nodes
      .filter(
        (node) =>
          (node.kind === 'query' || node.kind === 'fragment') && !node.builtin,
      )
      .map((node) => ({ node, ...around(graph, node.id).affected }))
      .filter((entry) => entry.dashboards > 1)
      .sort((a, b) => b.dashboards - a.dashboards || b.charts - a.charts),
    tables: of('table').map((node) => ({
      node,
      readers: (graph.children.get(node.id) ?? []).length,
    })),
    unused: nodes.filter(
      (node) =>
        node.kind !== 'table' &&
        node.kind !== 'dashboard' &&
        !graph.children.get(node.id)?.length,
    ),
  };
}

/** Items that have every word, those named by them before the others. */
export function search(graph: Graph, text: string): LineageNode[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (value: string) => {
    const lower = value.toLowerCase();
    return words.every((word) => lower.includes(word));
  };
  return graph.nodes
    .filter((node) => has(`${node.label} ${node.detail} ${node.description}`))
    .sort(
      (a, b) =>
        Number(has(b.label)) - Number(has(a.label)) ||
        KINDS.indexOf(b.kind) - KINDS.indexOf(a.kind) ||
        a.label.localeCompare(b.label),
    );
}
