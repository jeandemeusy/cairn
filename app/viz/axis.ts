/**
 * Axis helpers for the cartesian charts: round value ticks in the unit a
 * reader sees, and room around a linear x axis so the bars at its ends stay
 * inside the plot.
 */

const DAY = 86_400_000;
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
  const unit = options.volume
    ? (VOLUME_UNITS.find((size) => max >= size) ?? VOLUME_UNITS[2])
    : 1;
  const step = roundStep(max / unit / count) * unit;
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
  let max = 0;
  for (const row of rows) {
    let total = 0;
    for (const key of keys) {
      const raw = row[key];
      const value =
        raw === null || raw === undefined || raw === '' ? null : Number(raw);
      if (value === null || !Number.isFinite(value)) continue;
      if (value < 0) return null;
      total += value;
      if (!stacked) max = Math.max(max, value);
    }
    if (stacked) max = Math.max(max, total);
  }
  return max;
}

/**
 * The x domain of a linear axis with room for half a step either side, so a
 * bar centred on the first or last point is not cut in half. A date is a
 * day wide; a timestamp or a number takes its smallest gap, a day at most.
 */
export function paddedDomain(
  xs: number[],
  temporal: boolean,
  day: boolean,
): [number, number] | null {
  const sorted = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  let gap = Infinity;
  for (let at = 1; at < sorted.length; at++) {
    const diff = sorted[at] - sorted[at - 1];
    if (diff > 0) gap = Math.min(gap, diff);
  }
  const unit = day
    ? DAY
    : Number.isFinite(gap)
      ? temporal
        ? Math.min(gap, DAY)
        : gap
      : temporal
        ? DAY
        : 1;
  return [sorted[0] - unit / 2, sorted[sorted.length - 1] + unit / 2];
}
