import 'server-only';

import { coversPrevious, previousPlan, type Comparison } from './comparison';
import type { VisualizationType } from './config';
import { runVisualization, type VisualizationData } from './run';
import type { Step } from './transform';

const NO_HISTORY = 'Not enough history to compare';
/** The column the first or last value of the range's column is read under. */
const EDGE = 'compared_edge';

type Run = Parameters<typeof runVisualization>[0];

/**
 * Adds what a number tile's figure was over the previous period, when its
 * chart asks for it; any other chart comes back untouched and runs nothing
 * more. A comparison that cannot be made says why and never fails the tile.
 */
export async function withComparison(
  data: VisualizationData,
  type: VisualizationType | undefined,
  run: Run,
): Promise<VisualizationData> {
  if (
    type !== 'number' ||
    run.config.options.compare?.with !== 'previous' ||
    data.pending ||
    !data.rows.length
  )
    return data;
  try {
    return { ...data, comparison: await compare(run) };
  } catch {
    return {
      ...data,
      comparison: { missing: 'The comparison could not be computed' },
    };
  }
}

async function compare(run: Run): Promise<Comparison> {
  const { config, vars } = run;
  const plan = previousPlan(config, vars);
  if ('missing' in plan) return plan;
  const { range, before, period, window } = plan;
  // Keyed by the config itself: the chart's own key is its current window's.
  const rows = async (steps: Step[]) =>
    runVisualization({
      ...run,
      cacheKey: undefined,
      config: { steps, encoding: {}, options: {} },
    });
  const extremes = (
    steps: Step[],
    fn: 'min' | 'max',
    column: string,
    groupBy: string[] = [],
  ): Promise<VisualizationData> =>
    rows([
      ...steps,
      {
        op: 'aggregate',
        groupBy,
        measures: [{ fn, columns: [column], as: EDGE }],
      },
    ]);

  // Where the stored rows start, whatever the chart filters on: a client with
  // no earlier rows had nothing, which is not the same as nothing stored. A
  // column the chart's own steps make can only be read after them.
  const made = before.some(
    (step) =>
      ('as' in step && step.as === range.column) ||
      ('measures' in step &&
        step.measures.some((measure) => measure.as === range.column)),
  );
  // Each data source on its own: one that goes back far enough says nothing of
  // another that does not, and whose rows only the current window would have.
  const many = run.targets.length > 1;
  if (made && many) return { period, missing: NO_HISTORY };
  const start = await extremes(
    made ? before : [],
    'min',
    range.column,
    many ? ['network'] : [],
  );
  const edge = start.columns.findIndex((column) => column.name === EDGE);
  const type = start.columns[edge]?.type;
  const dates = type === 'date';
  if (dates && window.endsWith('h') && Number.parseInt(window, 10) % 24)
    return { period, missing: 'Days cannot be compared by the hour' };
  // The clock is only for times: a number counts back from its newest value.
  const clock = dates || type === 'timestamptz' || type === 'timestamp';
  const anchor =
    range.anchorColumn || range.anchor !== 'now' || !clock
      ? (await extremes(before, 'max', range.anchorColumn ?? range.column))
          .rows[0]?.[0]
      : new Date().toISOString();
  if (
    !start.rows.length ||
    !start.rows.every((row) => coversPrevious(window, row[edge], anchor, dates))
  )
    return { period, missing: NO_HISTORY };

  const previous = await runVisualization({
    ...run,
    cacheKey: undefined,
    config: { ...config, steps: plan.steps },
  });
  const name = config.encoding.y?.[0] ?? previous.columns[0]?.name;
  const at = previous.columns.findIndex((column) => column.name === name);
  return { period, previous: previous.rows[0]?.[at] ?? null };
}
