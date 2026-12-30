import { mergeFlows, NODE_WIDTH, type Flow } from './sankey';

/**
 * A Sankey between groups that do not stand in a line: clients that pay relays
 * and exits, exits that pay relays and each other. Each group is a side of a
 * shape, its names along it, and the bands cross the middle.
 */

/** More sides than this leave none long enough to read. */
export const MOST_SIDES = 6;
const MOST_ON_SIDE = 20;
const GAP = 13;
const LEAST = 2;
const ROOM = 20;
/** Left free at each end of a side, so names of two sides do not crowd a corner. */
const cornerOf = (length: number) => Math.max(14, length * 0.13);
/** How far apart two sides that face each other are, for their height. */
const APART = 2;

type Point = { x: number; y: number };

export type SideNode = {
  id: string;
  label: string;
  group: string;
  folded: number;
  /** What it sends and receives together. */
  value: number;
  /** Its middle, on the side. */
  x: number;
  y: number;
  /** Which way is out of the shape, in degrees. */
  turn: number;
  length: number;
};

export type SideLink = {
  source: SideNode;
  target: SideNode;
  value: number;
  row: unknown[] | null;
  path: string;
  thickness: number;
};

export type SidesLayout = {
  groups: string[];
  nodes: SideNode[];
  links: SideLink[];
};

type Side = { from: Point; to: Point; out: Point; length: number };

/** The groups of flows, those that only send first. */
export function groupsOf(flows: Flow[]): string[] {
  const net = new Map<string, number>();
  for (const { fromGroup = '', toGroup = '', value } of flows) {
    net.set(fromGroup, (net.get(fromGroup) ?? 0) + value);
    net.set(toGroup, (net.get(toGroup) ?? 0) - value);
  }
  const receives = new Set(flows.map((flow) => flow.toGroup ?? ''));
  return [...net.entries()]
    .sort(
      (a, b) =>
        Number(receives.has(a[0])) - Number(receives.has(b[0])) ||
        b[1] - a[1] ||
        a[0].localeCompare(b[0]),
    )
    .map(([group]) => group);
}

/**
 * The sides of a shape inside a box, clockwise from the left, with room for
 * labels. All are equally long: a side says which group, never how much.
 */
function sidesOf(
  count: number,
  width: number,
  height: number,
  label: number,
): Side[] {
  const turn = (2 * Math.PI) / count;
  const start = count === 2 ? Math.PI : Math.PI / 2 + turn;
  const corner = (at: number, end: -1 | 1): Point =>
    count === 2
      ? // Two sides face each other.
        { x: at === 0 ? -1 : 1, y: (at === 0 ? -end : end) * 1 }
      : {
          x: Math.cos(start + at * turn + (end * turn) / 2),
          y: Math.sin(start + at * turn + (end * turn) / 2),
        };
  const unit = Array.from({ length: count }, (_, at) => ({
    from: corner(at, -1),
    to: corner(at, 1),
  }));
  const points = unit.flatMap((side) => [side.from, side.to]);
  const [left, right] = [
    Math.min(...points.map((p) => p.x)),
    Math.max(...points.map((p) => p.x)),
  ];
  const [top, bottom] = [
    Math.min(...points.map((p) => p.y)),
    Math.max(...points.map((p) => p.y)),
  ];
  let sides: Side[] = [];
  // Labels point outwards, so how much room they need depends on the slant of
  // the sides, which depends on the room: a few rounds settle it.
  let need = { left: label, right: label, top: label, bottom: label };
  for (let round = 0; round < 4; round += 1) {
    const wide = Math.max(20, width - need.left - need.right);
    const tall = Math.max(20, height - need.top - need.bottom);
    const ratio = count === 2 ? APART : (right - left) / (bottom - top);
    const h = count === 2 ? tall : Math.min(tall, wide / ratio);
    const w = Math.min(wide, h * ratio);
    const x0 = need.left + (wide - w) / 2;
    const y0 = need.top + (tall - h) / 2;
    const place = (p: Point): Point => ({
      x: x0 + ((p.x - left) / (right - left)) * w,
      y: y0 + ((p.y - top) / (bottom - top)) * h,
    });
    sides = unit.map((side) => {
      const from = place(side.from);
      const to = place(side.to);
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      return {
        from,
        to,
        length,
        out: { x: (to.y - from.y) / length, y: -(to.x - from.x) / length },
      };
    });
    const most = (of: (side: Side) => number) =>
      Math.max(6, ...sides.map((side) => of(side) * label + 6));
    need = {
      left: most((side) => -side.out.x),
      right: most((side) => side.out.x),
      top: most((side) => -side.out.y),
      bottom: most((side) => side.out.y),
    };
  }
  return sides;
}

/** Lays flows between groups out as a shape with a side for each group. */
export function layoutSides(
  flows: Flow[],
  { width, height, label }: { width: number; height: number; label: number },
): SidesLayout {
  const merged = mergeFlows(flows);
  const groups = groupsOf(merged);
  if (!merged.length || groups.length < 2 || width <= 0 || height <= 0)
    return { groups, nodes: [], links: [] };
  const sides = sidesOf(groups.length, width, height, label);

  const idOf = (group: string, name: string) => `${group}\u0000${name}`;
  const values = new Map<
    string,
    { group: string; label: string; value: number }
  >();
  for (const flow of merged)
    for (const [group, name] of [
      [flow.fromGroup ?? '', flow.from],
      [flow.toGroup ?? '', flow.to],
    ]) {
      const id = idOf(group, name);
      const known = values.get(id) ?? { group, label: name, value: 0 };
      known.value += flow.value;
      values.set(id, known);
    }

  const stands = new Map<string, SideNode>();
  const byside = groups.map((group, at) => {
    const all = [...values.entries()]
      .filter(([, entry]) => entry.group === group)
      .sort((a, b) => b[1].value - a[1].value);
    const most = Math.min(
      MOST_ON_SIDE,
      Math.max(2, Math.floor((sides[at].length - 2 * cornerOf(sides[at].length)) / ROOM)),
    );
    const kept = all.length > most ? all.slice(0, most - 1) : all;
    const rest = all.slice(kept.length);
    const base = {
      group,
      x: 0,
      y: 0,
      length: 0,
      turn: (Math.atan2(sides[at].out.y, sides[at].out.x) * 180) / Math.PI,
    };
    const list = kept.map(([id, entry]) => {
      const node = { ...base, id, label: entry.label, folded: 0, value: entry.value };
      stands.set(id, node);
      return node;
    });
    if (rest.length) {
      const node = {
        ...base,
        id: idOf(group, '\u0000others'),
        label: `${rest.length} others`,
        folded: rest.length,
        value: rest.reduce((sum, [, entry]) => sum + entry.value, 0),
      };
      for (const [id] of rest) stands.set(id, node);
      list.push(node);
    }
    return list;
  });

  // One scale for every side, so equal amounts are equally thick.
  const scale = Math.min(
    ...byside.map((list, at) => {
      const total = list.reduce((sum, node) => sum + node.value, 0);
      const room =
        sides[at].length -
        2 * cornerOf(sides[at].length) -
        GAP * (list.length - 1) -
        LEAST * list.length;
      return Math.max(0, room) / total;
    }),
  );
  /** Where a point is on the way round the shape, in sides. */
  const round = new Map<SideNode, number>();
  byside.forEach((list, at) => {
    const side = sides[at];
    for (const node of list) node.length = LEAST + node.value * scale;
    // Spread over the whole side, so every side looks as long as it is.
    const used = list.reduce((sum, node) => sum + node.length, 0);
    const corner = cornerOf(side.length);
    const free = side.length - 2 * corner - used;
    const gap = list.length > 1 ? free / (list.length - 1) : 0;
    let along = list.length > 1 ? corner : (side.length - used) / 2;
    for (const node of list) {
      const share = (along + node.length / 2) / side.length;
      node.x = side.from.x + (side.to.x - side.from.x) * share;
      node.y = side.from.y + (side.to.y - side.from.y) * share;
      round.set(node, at + share);
      along += node.length + gap;
    }
  });

  type Pair = Omit<SideLink, 'path' | 'thickness'>;
  const pairs = new Map<string, Pair>();
  for (const flow of merged) {
    const source = stands.get(idOf(flow.fromGroup ?? '', flow.from))!;
    const target = stands.get(idOf(flow.toGroup ?? '', flow.to))!;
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
      });
  }

  // Bands leave a name in the order that keeps them from crossing: the first
  // one goes to whoever is furthest on, clockwise.
  const ends = new Map<SideNode, Array<{ pair: Pair; end: 'out' | 'in' }>>();
  for (const pair of pairs.values()) {
    for (const [node, end] of [
      [pair.source, 'out'],
      [pair.target, 'in'],
    ] as const)
      ends.set(node, [...(ends.get(node) ?? []), { pair, end }]);
  }
  const points = new Map<Pair, { out?: Point; in?: Point }>();
  for (const [node, list] of ends) {
    const at = groups.indexOf(node.group);
    const side = sides[at];
    const ahead = ({ pair, end }: (typeof list)[number]) => {
      const other = end === 'out' ? pair.target : pair.source;
      return (
        (round.get(other)! - round.get(node)! + groups.length) % groups.length
      );
    };
    list.sort((a, b) => ahead(b) - ahead(a));
    let along = -node.length / 2 + LEAST / 2;
    for (const { pair, end } of list) {
      const middle = along + (pair.value * scale) / 2;
      along += pair.value * scale;
      points.set(pair, {
        ...points.get(pair),
        [end]: {
          x: node.x + ((side.to.x - side.from.x) / side.length) * middle,
          y: node.y + ((side.to.y - side.from.y) / side.length) * middle,
        },
      });
    }
  }
  const text = (value: number) => value.toFixed(1);
  const links = [...pairs.values()].map((pair): SideLink => {
    const a = points.get(pair)!.out!;
    const b = points.get(pair)!.in!;
    const reach = Math.max(NODE_WIDTH * 2, Math.hypot(b.x - a.x, b.y - a.y) * 0.45);
    const inward = (p: Point, node: SideNode): Point => {
      const at = groups.indexOf(node.group);
      const { out } = sides[at];
      // Never past another side: a curve stays among its four points, so a
      // band whose points are inside is inside.
      const room = sides.flatMap((side, other) => {
        const toward = -(out.x * side.out.x + out.y * side.out.y);
        const away =
          (side.from.x - p.x) * side.out.x + (side.from.y - p.y) * side.out.y;
        return other !== at && toward > 0.001 ? [away / toward] : [];
      });
      const far = Math.min(reach, ...room.map((most) => most * 0.8));
      return { x: p.x - out.x * far, y: p.y - out.y * far };
    };
    const c = inward(a, pair.source);
    const d = inward(b, pair.target);
    return {
      ...pair,
      thickness: pair.value * scale,
      path: `M${text(a.x)},${text(a.y)}C${text(c.x)},${text(c.y)} ${text(d.x)},${text(d.y)} ${text(b.x)},${text(b.y)}`,
    };
  });
  return {
    groups,
    nodes: byside.flat(),
    links: links.sort((a, b) => b.value - a.value),
  };
}
