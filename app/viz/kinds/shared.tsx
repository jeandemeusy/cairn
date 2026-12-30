import type { Column } from './columns';
import type { Comparison } from '@/lib/viz/comparison';
import type { Encoding, Options, VisualizationType } from '@/lib/viz/config';

export { index, type Column } from './columns';

export type VisualizationProps = {
  type: VisualizationType;
  encoding: Encoding;
  options: Options;
  columns: Column[];
  rows: unknown[][];
  /** Table: every row, when `rows` is a search of them; bars keep its scale. */
  allRows?: unknown[][];
  height: number;
  /** The day a custom range ends on (`YYYY-MM-DD`), where the time axis stops. */
  rangeEnd?: string;
  /** The first and last hour (epoch milliseconds) of a window grouped by hour. */
  hoursFrom?: number;
  hoursTo?: number;
  /** Number: what the server found for its previous period. */
  comparison?: Comparison;
  /** The chart's title, for its description and its table's caption. */
  title?: string;
  /** Clicked row, for click-through; undefined when the chart is not linked. */
  onSelect?: (row: Record<string, unknown>) => void;
};

export function Missing({
  message,
  height,
}: {
  message: string;
  height: number;
}) {
  return (
    <div className="viz-missing" style={{ minHeight: Math.min(height, 160) }}>
      <p>{message}</p>
    </div>
  );
}
