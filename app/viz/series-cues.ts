import type { DrawnSeries } from './series';

/**
 * Ways to tell line series apart other than their colour: a dash pattern and
 * a marker shape, assigned by the series' position, which is also the
 * position its colour is dealt by. The first series stays a plain line, so a
 * chart of one series looks as it always did.
 */

export type Marker =
  | 'circle'
  | 'square'
  | 'triangle'
  | 'diamond'
  | 'cross'
  | 'plus';

export type Cue = { dash: string | undefined; marker: Marker };

const CUES: Cue[] = [
  { dash: undefined, marker: 'circle' },
  { dash: '7 4', marker: 'square' },
  { dash: '2 3', marker: 'triangle' },
  { dash: '10 3 2 3', marker: 'diamond' },
  { dash: '14 4', marker: 'cross' },
  { dash: '3 3 8 3', marker: 'plus' },
];

/** The cue for the series at this position; they repeat after six. */
export function seriesCue(at: number): Cue {
  return CUES[at % CUES.length];
}

/**
 * The cue of every line series, by series key. With a single series there is
 * nothing to tell apart, so there are none. Series switched off in the legend
 * keep their cue (they are only hidden for the moment); those hidden by the
 * chart's own settings do not count.
 */
export function seriesCues(series: DrawnSeries[]): Map<string, Cue> {
  const shown = series.filter((entry) => !entry.hidden);
  const cues = new Map<string, Cue>();
  if (shown.length < 2) return cues;
  shown.forEach((entry, at) => {
    if (entry.mark === 'line') cues.set(entry.key, seriesCue(at));
  });
  return cues;
}

/** The outline of a marker centred on a point, as an SVG path. */
export function markerPath(
  marker: Marker,
  cx: number,
  cy: number,
  r: number,
): string {
  const round = (value: number) => Math.round(value * 100) / 100;
  const at = (x: number, y: number) => `${round(cx + x)} ${round(cy + y)}`;
  switch (marker) {
    case 'circle':
      return `M${at(-r, 0)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
    case 'square':
      return `M${at(-r, -r)}L${at(r, -r)}L${at(r, r)}L${at(-r, r)}Z`;
    case 'triangle':
      return `M${at(0, -r)}L${at(r, r)}L${at(-r, r)}Z`;
    case 'diamond':
      return `M${at(0, -r)}L${at(r, 0)}L${at(0, r)}L${at(-r, 0)}Z`;
    case 'cross': {
      const t = r / 3;
      return `M${at(-r, -r + t)}L${at(-r + t, -r)}L${at(0, -t)}L${at(r - t, -r)}L${at(r, -r + t)}L${at(t, 0)}L${at(r, r - t)}L${at(r - t, r)}L${at(0, t)}L${at(-r + t, r)}L${at(-r, r - t)}L${at(-t, 0)}Z`;
    }
    case 'plus': {
      const t = r / 3;
      return `M${at(-t, -r)}L${at(t, -r)}L${at(t, -t)}L${at(r, -t)}L${at(r, t)}L${at(t, t)}L${at(t, r)}L${at(-t, r)}L${at(-t, t)}L${at(-r, t)}L${at(-r, -t)}L${at(-t, -t)}Z`;
    }
  }
}

/**
 * How many points apart to draw a marker so a line carries about `target` of
 * them however many points it has.
 */
export function markerEvery(points: number, target = 8): number {
  return Math.max(1, Math.ceil(points / target));
}
