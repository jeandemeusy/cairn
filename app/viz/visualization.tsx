'use client';

import { lazy, Suspense, useState, type ComponentType } from 'react';

import './viz.css';
import { ChartBoundary } from './chart-boundary';
import { Grid } from './kinds/grid';
import { Change } from './change';
import { Figure } from './figure';
import { comparisonLine } from './kinds/comparison';
import { numberFigure } from './kinds/number';
import { Sankey } from './kinds/sankey';
import { Share } from './kinds/share';
import { Missing, type Column, type VisualizationProps } from './kinds/shared';
import { Table } from './kinds/table';

export { Missing, numberFigure };
export type { Column, VisualizationProps };

// The two kinds drawn with the chart library load on demand: a page without a
// chart never downloads it, and one with a chart gets it in its own chunk
// after the page itself. A rejected lazy component stays rejected, so a retry
// makes a fresh one from the same static import.
type ChartKind = 'cartesian' | 'pie';
const LOADERS: Record<
  ChartKind,
  () => Promise<{ default: ComponentType<VisualizationProps> }>
> = {
  cartesian: () =>
    import('./kinds/cartesian').then((module) => ({
      default: module.Cartesian,
    })),
  pie: () =>
    import('./kinds/pie').then((module) => ({ default: module.PieView })),
};
const FIRST = {
  cartesian: lazy(LOADERS.cartesian),
  pie: lazy(LOADERS.pie),
};

/** Stands in for a chart while its code loads, as tall as the chart will be. */
function ChartLoading({ height }: { height: number }) {
  return (
    <output className="viz-missing" style={{ minHeight: height }}>
      <p>Loading chart</p>
    </output>
  );
}

/** A chart loaded on demand, with a way to try again when the load fails. */
function LazyChart({
  kind,
  ...props
}: VisualizationProps & { kind: ChartKind }) {
  const [retried, setRetried] = useState<ReturnType<typeof lazy> | null>(null);
  const View = (retried ?? FIRST[kind]) as ComponentType<VisualizationProps>;
  return (
    <ChartBoundary
      height={props.height}
      onRetry={() => setRetried(lazy(LOADERS[kind]))}
    >
      <Suspense fallback={<ChartLoading height={props.height} />}>
        <View {...props} />
      </Suspense>
    </ChartBoundary>
  );
}

/**
 * Draws a visualization's rows as its chart type.
 *
 * Rows come from the server already shaped by the visualization's steps; each
 * kind only maps columns to marks, as `encoding` says. Colours, rules and type
 * all come from the active palette, so a chart here looks like the dashboard's
 * own charts in either visual style.
 */
export function VisualizationBody(props: VisualizationProps) {
  const { type, columns, rows, height } = props;
  if (!columns.length)
    return <Missing message="No data stored yet." height={height} />;
  switch (type) {
    case 'number': {
      const { figure, unit, note } = numberFigure(
        props.encoding,
        props.options,
        columns,
        rows,
      );
      const change = comparisonLine(
        props.encoding,
        props.options,
        columns,
        rows,
        props.comparison,
      );
      return (
        <div
          className="viz-number"
          style={{ minHeight: Math.min(height, 140) }}
        >
          <strong>
            <Figure figure={figure} unit={unit} />
          </strong>
          {(change || note) && (
            <p>
              {change && <Change line={change} />}
              {change && note && ' · '}
              {note}
            </p>
          )}
        </div>
      );
    }
    case 'line':
    case 'area':
    case 'bar':
      return <LazyChart kind="cartesian" {...props} />;
    case 'share':
      return <Share {...props} />;
    case 'pie':
      return <LazyChart kind="pie" {...props} />;
    case 'heatmap':
      return <Grid {...props} cohort={false} />;
    case 'cohort':
      return <Grid {...props} cohort />;
    case 'sankey':
      return <Sankey {...props} />;
    case 'table':
      return <Table {...props} />;
    default:
      return (
        <Missing
          message={`Unknown chart type ${String(type)}`}
          height={height}
        />
      );
  }
}
