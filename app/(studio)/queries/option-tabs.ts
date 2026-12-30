import type { Options, VisualizationType } from '@/lib/viz/config';

/**
 * The rules of the settings panel under a chart, apart from its drawing: which
 * tabs a chart type has, and how stacking reads and writes as one choice.
 */

export const CARTESIAN: VisualizationType[] = ['line', 'area', 'bar'];

export type Tab = 'data' | 'columns' | 'display' | 'axes' | 'series';

/** The tabs a chart type has a use for. */
export function tabsOf(type: VisualizationType): Tab[] {
  if (CARTESIAN.includes(type)) return ['data', 'display', 'axes', 'series'];
  if (type === 'share' || type === 'pie') return ['data', 'display', 'series'];
  if (type === 'table') return ['data', 'columns', 'display'];
  if (type === 'heatmap' || type === 'cohort' || type === 'sankey')
    return ['data'];
  return ['data', 'display'];
}

export type Stacking = 'none' | 'stacked' | 'percent';

/** `stacked` and `normalize` as the one choice they are; lines do not stack. */
export function stackingOf(
  type: VisualizationType,
  options: Options,
): Stacking {
  if (options.normalize) return 'percent';
  return options.stacked && type !== 'line' ? 'stacked' : 'none';
}

export function stackingPatch(choice: Stacking): Partial<Options> {
  return {
    stacked: choice === 'stacked' || undefined,
    normalize: choice === 'percent' || undefined,
  };
}
