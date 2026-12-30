'use client';

import { memo } from 'react';
import { WidgetTile, type WidgetPayload } from '../../viz/widget-tile';
import { type DashboardWidget } from '../api';
import { useSession } from '../session';
import { readsOf, type DraftWidget, useWidgetData } from './widget-data';

/** A chart to read from a script, and the filters its rows depend on. */
export type CodedChart = {
  id: string;
  title: string;
  isPrivate: boolean;
  reads: string[];
};

export type TileLink = NonNullable<DashboardWidget['options']['link']>;

type VisualizationWidgetProps = {
  widget: DraftWidget;
  payload: WidgetPayload | null;
  network: string;
  vars: Record<string, string | undefined>;
  expanded: string | null;
  onExpand: (id: string | null) => void;
  /** Follows the widget's link with a clicked row; stable across renders. */
  onLink?: (link: TileLink, row: Record<string, unknown>) => void;
  /** Opens the dialog that makes embed links for this chart; editors only. */
  onEmbed?: (chart: { id: string; title: string }) => void;
  /** Opens the dialog that says how a script reads this chart's rows. */
  onCode?: (chart: CodedChart) => void;
  /** Its query is being run, or its chart recomputed for new variables. */
  busy?: 'running' | 'updating';
  sources?: string;
  /** What must be chosen first, when a filter it needs is not set: the tile is drawn blurred. */
  waiting?: string;
};

/**
 * A chart tile on the dashboard. Memoised: a tile redraws only when its own
 * data, its widget or its busy state changes, so switching a variable that
 * three charts read redraws three charts, not thirty.
 */
export const VisualizationWidget = memo(
  VisualizationWidgetTile,
  (before, after) =>
    before.widget === after.widget &&
    before.payload === after.payload &&
    before.network === after.network &&
    before.busy === after.busy &&
    before.sources === after.sources &&
    before.waiting === after.waiting &&
    Boolean(before.onLink) === Boolean(after.onLink) &&
    before.onEmbed === after.onEmbed &&
    before.onCode === after.onCode &&
    (before.expanded === before.widget.id) ===
      (after.expanded === after.widget.id) &&
    // Only a tile fetching its own data (while editing) reads the variables.
    (before.vars === after.vars ||
      (after.payload !== null &&
        (!after.widget.visualization ||
          [...readsOf(after.widget.visualization)].every(
            (name) => before.vars[name] === after.vars[name],
          )))),
);

function VisualizationWidgetTile({
  widget,
  payload,
  network,
  vars,
  expanded,
  onExpand,
  onLink,
  onEmbed,
  onCode,
  busy,
  sources,
  waiting,
}: VisualizationWidgetProps) {
  const link = widget.options.link;
  const onSelect =
    link && onLink
      ? (row: Record<string, unknown>) => onLink(link, row)
      : undefined;
  const own = useWidgetData(
    widget.visualization?.id ?? null,
    network,
    vars,
    payload !== null,
    sources,
  );
  const { user } = useSession();
  const visualization = widget.visualization;
  if (!visualization) {
    return (
      <WidgetTile
        id={widget.id}
        title={widget.options.title ?? 'Removed chart'}
        spec={{ type: 'table', encoding: {}, options: {} }}
        payload={{
          state: 'error',
          error: { status: 404, message: 'This chart was removed.' },
        }}
        width={12}
        height={widget.height}
        expanded={expanded}
        onExpand={onExpand}
      />
    );
  }
  return (
    <WidgetTile
      id={widget.id}
      title={widget.options.title ?? visualization.title}
      spec={{
        type: visualization.type,
        encoding: visualization.config.encoding,
        options: visualization.config.options,
      }}
      payload={payload ?? own}
      waiting={waiting}
      subtitle={visualization.queryTitle}
      busy={busy}
      detailVars={Object.fromEntries([...readsOf(visualization)].map((name) => [name, vars[name]]))}
      detailConfig={visualization.config}
      detailNetwork={network}
      detailSources={sources}
      detailChart={visualization.queryVisibility !== 'private' || user ? { id: visualization.id, updatedAt: visualization.updatedAt } : undefined}
      width={12}
      height={widget.height}
      note={widget.options.note}
      expanded={expanded}
      onExpand={onExpand}
      onSelect={onSelect}
      onEmbed={
        onEmbed
          ? () => onEmbed({ id: visualization.id, title: widget.options.title ?? visualization.title })
          : undefined
      }
      // No script can read a chart whose query is archived, but an editor's.
      onCode={
        onCode && !visualization.queryArchived
          ? () =>
              onCode({
                id: visualization.id,
                title: widget.options.title ?? visualization.title,
                isPrivate: visualization.queryVisibility === 'private',
                reads: [...readsOf(visualization)],
              })
          : undefined
      }
      // Every figure leads to the query it is computed from — unless that
      // query is private and the viewer could not open it anyway.
      source={
        visualization.queryVisibility !== 'private' || user
          ? {
              href: `/queries/${visualization.query}?tab=charts&chart=${visualization.id}`,
              label: `Open the query behind this: ${visualization.queryTitle}`,
              resultsHref: `/queries/${visualization.query}?tab=results`,
            }
          : undefined
      }
    />
  );
}
