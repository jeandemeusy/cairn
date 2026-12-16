import type { Encoding, Options, VisualizationType } from '@/lib/viz/config';

export type Column = { name: string; type: string };

export type VisualizationProps = {
  type: VisualizationType;
  encoding: Encoding;
  options: Options;
  columns: Column[];
  rows: unknown[][];
  height: number;
  /** The day a custom range ends on (`YYYY-MM-DD`), where the time axis stops. */
  rangeEnd?: string;
  /** The chart's title, for its description and its table's caption. */
  title?: string;
  /** Clicked row, for click-through; undefined when the chart is not linked. */
  onSelect?: (row: Record<string, unknown>) => void;
};

export function index(columns: Column[], name: string | undefined): number {
  return name ? columns.findIndex((column) => column.name === name) : -1;
}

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
