'use client';

import { lazy, Suspense } from 'react';

import './viz.css';
import { Grid } from './kinds/grid';
import { numberFigure } from './kinds/number';
import { Share } from './kinds/share';
import { Missing, type Column, type VisualizationProps } from './kinds/shared';
import { Table } from './kinds/table';

export { Missing, numberFigure };
export type { Column, VisualizationProps };

// The two kinds drawn with the chart library load on demand: a page without a
// chart never downloads it, and one with a chart gets it in its own chunk
// after the page itself.
const Cartesian = lazy(() =>
  import('./kinds/cartesian').then((module) => ({ default: module.Cartesian })),
);
const PieView = lazy(() =>
  import('./kinds/pie').then((module) => ({ default: module.PieView })),
);

/** Stands in for a chart while its code loads, as tall as the chart will be. */
function ChartLoading({ height }: { height: number }) {
  return (
    <output className="viz-missing" style={{ minHeight: height }}>
      <p>Loading chart</p>
    </output>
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
      const { figure, note } = numberFigure(
        props.encoding,
        props.options,
        columns,
        rows,
      );
      return (
        <div
          className="viz-number"
          style={{ minHeight: Math.min(height, 140) }}
        >
          <strong>{figure}</strong>
          {note && <p>{note}</p>}
        </div>
      );
    }
    case 'line':
    case 'area':
    case 'bar':
      return (
        <Suspense fallback={<ChartLoading height={height} />}>
          <Cartesian {...props} />
        </Suspense>
      );
    case 'share':
      return <Share {...props} />;
    case 'pie':
      return (
        <Suspense fallback={<ChartLoading height={height} />}>
          <PieView {...props} />
        </Suspense>
      );
    case 'heatmap':
      return <Grid {...props} cohort={false} />;
    case 'cohort':
      return <Grid {...props} cohort />;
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
