/** Where a tile is drawn on the grid. */
export type TileBox = { id: string; top: number; left: number };

/** Tile ids as they read on screen: down the page, then left to right. */
export function displayOrder(boxes: TileBox[]): string[] {
  return [...boxes]
    .sort((a, b) => a.top - b.top || a.left - b.left)
    .map((box) => box.id);
}

/**
 * The failed tile to visit next: the first one after the last visited, in
 * display order, wrapping round. The last visited keeps its place even once it
 * has recovered; if it is gone, the walk starts over.
 */
export function nextFailed(
  order: string[],
  failed: ReadonlySet<string>,
  last: string | null,
): string | null {
  const from = last === null ? -1 : order.indexOf(last);
  for (let step = 1; step <= order.length; step += 1) {
    const id = order[(from + step) % order.length];
    if (failed.has(id)) return id;
  }
  return null;
}
