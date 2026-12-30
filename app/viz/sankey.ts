/**
 * Where the pieces of a Sankey chart go: names as blocks in columns, amounts
 * as bands between them, each as tall as what goes through it.
 */

export type Flow = {
  from: string;
  to: string;
  value: number;
  /** What each name is, a client or a relay say; both or neither. */
  fromGroup?: string;
  toGroup?: string;
  /** The row it was read from; none for several rows added up. */
  row: unknown[] | null;
};

export type SankeyNode = {
  id: string;
  label: string;
  /** What several folded names stand for; empty for a name of its own. */
  folded: number;
  group: string | undefined;
  column: number;
  value: number;
  x: number;
  y: number;
  height: number;
};

export type SankeyLink = {
  source: SankeyNode;
  target: SankeyNode;
  value: number;
  row: unknown[] | null;
  /** The middle of the band at each end, and how thick it is. */
  y0: number;
  y1: number;
  thickness: number;
};

export type SankeyLayout = {
  nodes: SankeyNode[];
  links: SankeyLink[];
  columns: number;
};

export const NODE_WIDTH = 12;
/** More columns than this read as a tangle: names are then drawn on two sides. */
const MOST_COLUMNS = 5;
const MOST_IN_COLUMN = 20;
/** A block and the space under it take at least this, so labels never touch. */
const GAP = 13;
const LEAST = 2;
const ROOM = 20;

/** One flow per pair, largest first; what is nothing or less has no width. */
export function mergeFlows(flows: Flow[]): Flow[] {
  const byPair = new Map<string, Flow>();
  for (const flow of flows) {
    if (!(flow.value > 0) || !Number.isFinite(flow.value)) continue;
    const key = JSON.stringify([
      flow.fromGroup,
      flow.from,
      flow.toGroup,
      flow.to,
    ]);
    const known = byPair.get(key);
    byPair.set(
      key,
      known
        ? { ...known, value: known.value + flow.value, row: null }
        : { ...flow },
    );
  }
  return [...byPair.values()].sort((a, b) => b.value - a.value);
}

/**
 * How many steps from the start each name is, or null when names lead back to
 * themselves, or through more steps than can be read.
 */
function depths(flows: Flow[]): Map<string, number> | null {
  const depth = new Map<string, number>();
  for (const flow of flows) {
    depth.set(flow.from, 0);
    depth.set(flow.to, 0);
  }
  for (let round = 0; round <= MOST_COLUMNS; round += 1) {
    let moved = false;
    for (const { from, to } of flows) {
      const least = depth.get(from)! + 1;
      if (depth.get(to)! >= least) continue;
      if (least >= MOST_COLUMNS) return null;
      depth.set(to, least);
      moved = true;
    }
    if (!moved) return depth;
  }
  return null;
}

/**
 * The column of each group when groups stand in a line, each sending to the
 * next one only; null when they do not, or when flows have no groups.
 */
export function groupColumns(flows: Flow[]): Map<string, number> | null {
  const between = flows.flatMap(({ fromGroup, toGroup, value }) =>
    value > 0 && fromGroup !== undefined && toGroup !== undefined
      ? [{ from: fromGroup, to: toGroup, value, row: null }]
      : [],
  );
  if (!between.length) return null;
  const columns = depths(between);
  return columns &&
    between.every(({ from, to }) => columns.get(to)! - columns.get(from)! === 1)
    ? columns
    : null;
}

/**
 * Lays flows out from left to right in a box.
 *
 * A name that receives and sends stands between the two, so `client → relay`
 * and `relay → exit` read as one path. When that cannot be drawn, because two
 * names send to each other, every sender is on the left and every receiver on
 * the right, and a name that does both is on each side. Groups that stand in a
 * line each have a column of their own.
 */
export function layoutSankey(
  flows: Flow[],
  { width, height }: { width: number; height: number },
): SankeyLayout {
  const merged = mergeFlows(flows);
  if (!merged.length || width <= 0 || height <= 0)
    return { nodes: [], links: [], columns: 0 };
  const byGroup = groupColumns(merged);
  const depth = byGroup ? null : depths(merged);
  const place = (name: string, sends: boolean, group: string | undefined) => {
    const column = byGroup
      ? byGroup.get(group!)!
      : depth
        ? depth.get(name)!
        : sends
          ? 0
          : 1;
    const id = byGroup
      ? `${column}\u0000${group}\u0000${name}`
      : `${column}\u0000${name}`;
    return { id, column };
  };

  // What goes through each name, to know which to keep.
  type Through = {
    label: string;
    group: string | undefined;
    column: number;
    in: number;
    out: number;
  };
  const through = new Map<string, Through>();
  const add = (flow: Flow, sends: boolean) => {
    const name = sends ? flow.from : flow.to;
    const group = sends ? flow.fromGroup : flow.toGroup;
    const { id, column } = place(name, sends, group);
    const entry = through.get(id) ?? {
      label: name,
      group,
      column,
      in: 0,
      out: 0,
    };
    entry[sends ? 'out' : 'in'] += flow.value;
    through.set(id, entry);
  };
  for (const flow of merged) {
    add(flow, true);
    add(flow, false);
  }
  const size = (entry: Through) => Math.max(entry.in, entry.out);
  const columns = Math.max(...[...through.values()].map((e) => e.column)) + 1;

  // The smallest of a column that is too full stand together as "n others".
  const most = Math.min(MOST_IN_COLUMN, Math.max(2, Math.floor(height / ROOM)));
  const stands = new Map<string, string>();
  const nodes = new Map<string, SankeyNode>();
  for (let column = 0; column < columns; column += 1) {
    const here = [...through.entries()]
      .filter(([, entry]) => entry.column === column)
      .sort((a, b) => size(b[1]) - size(a[1]));
    const kept = here.length > most ? here.slice(0, most - 1) : here;
    const rest = here.slice(kept.length);
    const x =
      columns === 1 ? 0 : (column * (width - NODE_WIDTH)) / (columns - 1);
    const base = { column, x, y: 0, height: 0, value: 0 };
    for (const [id, entry] of kept) {
      stands.set(id, id);
      nodes.set(id, {
        ...base,
        id,
        label: entry.label,
        group: entry.group,
        folded: 0,
      });
    }
    if (!rest.length) continue;
    const id = `${column}\u0000\u0000others`;
    for (const [other] of rest) stands.set(other, id);
    nodes.set(id, {
      ...base,
      id,
      label: `${rest.length} others`,
      group: rest[0][1].group,
      folded: rest.length,
    });
  }

  const pairs = new Map<string, SankeyLink>();
  const sums = new Map<string, { in: number; out: number }>();
  for (const flow of merged) {
    const source = nodes.get(stands.get(place(flow.from, true, flow.fromGroup).id)!)!;
    const target = nodes.get(stands.get(place(flow.to, false, flow.toGroup).id)!)!;
    const key = `${source.id}\u0001${target.id}`;
    const known = pairs.get(key);
    if (known) {
      known.value += flow.value;
      known.row = null;
    } else
      pairs.set(key, {
        source,
        target,
        value: flow.value,
        row: source.folded || target.folded ? null : flow.row,
        y0: 0,
        y1: 0,
        thickness: 0,
      });
    for (const [node, side] of [
      [source, 'out'],
      [target, 'in'],
    ] as const) {
      const sum = sums.get(node.id) ?? { in: 0, out: 0 };
      sum[side] += flow.value;
      sums.set(node.id, sum);
    }
  }
  const links = [...pairs.values()];
  for (const node of nodes.values()) {
    const sum = sums.get(node.id)!;
    node.value = Math.max(sum.in, sum.out);
  }

  // One scale for every column, so equal amounts are equally tall.
  const byColumn = Array.from({ length: columns }, (_, column) =>
    [...nodes.values()].filter((node) => node.column === column),
  );
  const scale = Math.min(
    ...byColumn.map((list) => {
      const total = list.reduce((sum, node) => sum + node.value, 0);
      const room = height - GAP * (list.length - 1) - LEAST * list.length;
      return Math.max(0, room) / total;
    }),
  );
  byColumn.forEach((list, column) => {
    // The first column is largest first; the next ones follow what they
    // receive, which keeps the bands from crossing more than they must.
    const pull = (node: SankeyNode) => {
      const into = links.filter((link) => link.target === node);
      const total = into.reduce((sum, link) => sum + link.value, 0);
      return total
        ? into.reduce(
            (sum, { source, value }) =>
              sum + (source.y + source.height / 2) * value,
            0,
          ) / total
        : 0;
    };
    const at = new Map(list.map((node) => [node, column ? pull(node) : 0]));
    list.sort(
      (a, b) =>
        Math.sign(a.folded) - Math.sign(b.folded) ||
        at.get(a)! - at.get(b)! ||
        b.value - a.value,
    );
    for (const node of list) node.height = LEAST + node.value * scale;
    const used =
      list.reduce((sum, node) => sum + node.height, 0) + GAP * (list.length - 1);
    let y = (height - used) / 2;
    for (const node of list) {
      node.y = y;
      y += node.height + GAP;
    }
  });

  for (const node of nodes.values()) {
    for (const [end, other, mid] of [
      ['source', 'target', 'y0'],
      ['target', 'source', 'y1'],
    ] as const) {
      const own = links
        .filter((link) => link[end] === node)
        .sort((a, b) => a[other].column - b[other].column || a[other].y - b[other].y);
      const total = own.reduce((sum, link) => sum + link.value, 0) * scale;
      let y = node.y + (node.height - total) / 2;
      // Less in than out, or the other way: the bands hang from the top.
      if (total < node.height - LEAST) y = node.y + LEAST / 2;
      for (const link of own) {
        link.thickness = link.value * scale;
        link[mid] = y + link.thickness / 2;
        y += link.thickness;
      }
    }
  }
  return {
    nodes: [...nodes.values()],
    links: links.sort((a, b) => b.value - a.value),
    columns,
  };
}

/** `0x1234…cdef` for a long hash, else the text cut to `most` characters. */
export function shortName(text: string, most: number): string {
  const short = /^0x[0-9a-f]{16,}$/i.test(text)
    ? `${text.slice(0, 6)}…${text.slice(-4)}`
    : text;
  return short.length > most
    ? `${short.slice(0, Math.max(1, most - 1))}…`
    : short;
}
