/**
 * Axis helpers for the cartesian charts: round value ticks in the unit a
 * reader sees, and room around a linear x axis so the bars at its ends stay
 * inside the plot.
 */

import { DAY, HOUR } from '@/lib/viz/range';

/** Unit sizes in gigabytes, the way `volume` picks GB, MB or KB. */
const VOLUME_UNITS = [1, 1e-3, 1e-6];

/** Step sizes that read round: 1, 2, 2.5, 5 times a power of ten. */
function roundStep(rough: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    if (factor * magnitude >= rough) return factor * magnitude;
  }
  return 10 * magnitude;
}

/** A round step that cuts `span` into about `count` parts, in the unit the labels use. */
function stepFor(span: number, volume: boolean | undefined, count: number) {
  const unit = volume
    ? (VOLUME_UNITS.find((size) => span >= size) ?? VOLUME_UNITS[2])
    : 1;
  return roundStep(span / unit / count) * unit;
}

/**
 * Ticks from zero up to just above `max`, a round step apart in the unit the
 * labels use. `volume` is for gigabytes, whose labels switch between GB, MB
 * and KB, so a step is round in MB (100, 200) and not in GB (0.095, 0.19).
 * Null when there is nothing sensible to draw.
 */
export function niceTicks(
  max: number,
  options: { volume?: boolean; count?: number } = {},
): number[] | null {
  if (!Number.isFinite(max) || max <= 0) return null;
  const count = options.count ?? 4;
  const step = stepFor(max, options.volume, count);
  const ticks: number[] = [];
  for (let at = 0; at < count + 2; at++) {
    const tick = Number((at * step).toPrecision(12));
    ticks.push(tick);
    if (tick >= max) break;
  }
  return ticks;
}

/**
 * The largest value an axis must show: the biggest stacked total when the
 * series stack, else the biggest single value. Null when some value is
 * negative, since ticks from zero would cut it off.
 */
export function axisMax(
  rows: Array<Record<string, unknown>>,
  keys: string[],
  stacked: boolean,
): number | null {
  const extent = axisExtent(rows, keys, stacked);
  return extent.min < 0 ? null : extent.max;
}

/**
 * The lowest and highest value an axis must show, zero always included. When
 * the series stack, positive and negative values stack apart, on either side
 * of zero, as the chart draws them.
 */
export function axisExtent(
  rows: Array<Record<string, unknown>>,
  keys: string[],
  stacked: boolean,
): { min: number; max: number } {
  let min = 0;
  let max = 0;
  for (const row of rows) {
    let above = 0;
    let below = 0;
    for (const key of keys) {
      const raw = row[key];
      const value =
        raw === null || raw === undefined || raw === '' ? null : Number(raw);
      if (value === null || !Number.isFinite(value)) continue;
      if (stacked) {
        if (value >= 0) above += value;
        else below += value;
      } else {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
    if (stacked) {
      min = Math.min(min, below);
      max = Math.max(max, above);
    }
  }
  return { min, max };
}

/**
 * Ticks for a left and a right axis that put zero on the same line: each axis
 * keeps its own round step, and both get as many steps below zero, and as many
 * above, as the one that needs the most. Their grid lines then coincide too.
 * Null when an axis has nothing to draw.
 */
export function alignedTicks(
  extents: Array<{ min: number; max: number; volume?: boolean }>,
  count = 4,
): number[][] | null {
  const steps = extents.map(({ min, max, volume }) =>
    max - min > 0 && Number.isFinite(max - min)
      ? stepFor(max - min, volume, count)
      : null,
  );
  if (steps.some((step) => step === null)) return null;
  // A hair under a whole step stays one step: 0.30000000000000004 / 0.1.
  const reach = (value: number, step: number) => Math.ceil(value / step - 1e-9);
  const below = Math.max(
    ...extents.map(({ min }, at) => reach(-min, steps[at]!)),
  );
  const above = Math.max(
    ...extents.map(({ max }, at) => reach(max, steps[at]!)),
  );
  return steps.map((step) => {
    const ticks: number[] = [];
    for (let at = -below; at <= above; at++)
      ticks.push(Number((at * step!).toPrecision(12)) || 0);
    return ticks;
  });
}

/**
 * Whether times are buckets of an hour: all on the hour, and not all at
 * midnight as days are. The last may be the point for now that ends the axis.
 */
function areHours(sorted: number[]): boolean {
  return (
    sorted.some((time) => time % HOUR === 0 && time % DAY !== 0) &&
    sorted.slice(0, -1).every((time) => time % HOUR === 0)
  );
}

/**
 * The step of a linear x axis: a date is a day and an hour bucket an hour,
 * however far apart they are; another timestamp or a number takes its smallest
 * gap, a day at most for a timestamp.
 */
function stepOf(sorted: number[], temporal: boolean, day: boolean): number {
  if (day) return DAY;
  if (temporal && areHours(sorted)) return HOUR;
  let gap = Infinity;
  for (let at = 1; at < sorted.length; at++) {
    const diff = sorted[at] - sorted[at - 1];
    if (diff > 0) gap = Math.min(gap, diff);
  }
  if (!Number.isFinite(gap)) return temporal ? DAY : 1;
  return temporal ? Math.min(gap, DAY) : gap;
}

function finiteSorted(xs: number[]): number[] {
  return xs.filter(Number.isFinite).sort((a, b) => a - b);
}

/** The fewest steps a bar's width is measured against, so a short axis does not draw slabs. */
const MIN_STEPS = 7;

/**
 * The x domain of a linear axis with room for half a step either side, so a
 * bar centred on the first or last point is not cut in half, and the width of
 * each bar: nine tenths of one step, as a percent of the axis, split between
 * the `groups` bars drawn side by side. The chart library would otherwise make
 * a bar as wide as the smallest gap between two points, so days missing from
 * the data would widen every bar and hide the gap. With `hours`, the first and
 * last hour of a window, the axis covers them all, data or not. Null without points; no
 * `barSize` without bars to draw.
 */
export function linearBarAxis(
  xs: number[],
  temporal: boolean,
  day: boolean,
  groups: number,
  hours?: { from: number; to: number },
): { domain: [number, number]; barSize: string | undefined } | null {
  const sorted = finiteSorted(xs);
  if (!sorted.length) return null;
  const window = temporal && !day ? hours : undefined;
  const unit = window ? HOUR : stepOf(sorted, temporal, day);
  const first = Math.min(sorted[0], window?.from ?? Infinity);
  const last = Math.max(sorted[sorted.length - 1], window?.to ?? -Infinity);
  const span = Math.max(last - first + unit, MIN_STEPS * unit);
  return {
    domain: [first - unit / 2, last + unit / 2],
    barSize:
      groups < 1
        ? undefined
        : `${Number(((90 * unit) / span / groups).toPrecision(6))}%`,
  };
}

/** Ticks for an axis over a window of hours: every 6 hours, or 12 past a day. */
export function hourTicks({ from, to }: { from: number; to: number }): number[] {
  const step = (to - from > DAY ? 12 : 6) * HOUR;
  const ticks: number[] = [];
  for (let at = Math.ceil(from / step) * step; at <= to; at += step)
    ticks.push(at);
  return ticks;
}
