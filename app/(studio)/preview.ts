import { variablesOf } from '@/lib/viz/config';

import type { WidgetPayload } from '../viz/widget-tile';
import type { DashboardRecord, DashboardWidget } from './api';
import type { DataResponse } from './dashboards/widget-data';

/** How many chart tiles Home draws of the dashboard it previews. */
export const PREVIEW_TILES = 4;
/** How many dashboards are tried for one with something to draw. */
const PREVIEW_DASHBOARDS = 3;

/**
 * The dashboards a first visit may be shown, the most recently updated first.
 * Signed out that is public ones only, never one reached by its link alone.
 */
export function pickDashboards<
  T extends Pick<DashboardRecord, 'visibility' | 'updatedAt'> & {
    charts?: number;
  },
>(dashboards: ReadonlyArray<T>, signedIn: boolean): T[] {
  return dashboards
    .filter(
      (dashboard) =>
        dashboard.charts &&
        (signedIn || dashboard.visibility === 'public'),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, PREVIEW_DASHBOARDS);
}

export type Preview = {
  slug: string;
  title: string;
  tiles: Array<{ widget: DashboardWidget; payload: WidgetPayload }>;
  vars: DataResponse['vars'];
  network: string;
};

/** The chart tiles a reader may read, in the order they are drawn. */
function chartsOf(widgets: DashboardWidget[]): DashboardWidget[] {
  const charts = widgets.filter(
    // A reader is sent no query for a chart they may not read.
    (widget) => widget.kind === 'visualization' && widget.visualization?.query,
  );
  // A saved layout says where tiles are drawn; without one, they are in order.
  if (charts.every((widget) => widget.options.layout))
    charts.sort(
      (a, b) =>
        a.options.layout!.row - b.options.layout!.row ||
        a.options.layout!.column - b.options.layout!.column,
    );
  return charts;
}

/**
 * The first chart tiles of a dashboard as its page opens it: the data, the
 * variables and the data source are all the server's answer. A tile with
 * nothing to show, hidden or waiting for a filter, is passed over.
 */
async function previewOf(
  { slug, title }: Pick<DashboardRecord, 'slug' | 'title'>,
  get: <T>(path: string) => Promise<T>,
): Promise<Preview | null> {
  const path = `/api/v1/dashboards/${slug}`;
  const { dashboard } = await get<{ dashboard: DashboardRecord }>(path);
  const source = dashboard.variables.find((entry) => entry.type === 'network');
  const tiles: Preview['tiles'] = [];
  let vars: Preview['vars'] = {};
  // Required variables the server found unset: `all` can be one, with a value.
  const unset = new Set<string>();
  const waiting = (widget: DashboardWidget) => {
    const needed = variablesOf(widget.visualization!.config);
    const { requires } = widget.options;
    if (requires) needed.add(requires);
    return dashboard.variables.some(
      (variable) => needed.has(variable.name) && !vars[variable.name],
    );
  };
  let left = chartsOf(dashboard.widgets);
  while (left.length && tiles.length < PREVIEW_TILES) {
    const batch = left.splice(0, PREVIEW_TILES - tiles.length);
    const search = new URLSearchParams(
      batch.map((widget) => ['widget', widget.id]),
    );
    const data = await get<DataResponse>(`${path}/data?${search}`);
    vars = { ...data.vars };
    if (source?.fixed) vars[source.name] = source.default;
    for (const widget of batch) {
      const entry = data.widgets.find((each) => each.id === widget.id);
      const { requires } = widget.options;
      if (entry?.state === 'hidden' && requires) unset.add(requires);
      if (waiting(widget)) continue;
      if (entry?.state === 'ok')
        tiles.push({ widget, payload: { state: 'ok', data: entry.data } });
      else if (entry?.state === 'error')
        tiles.push({ widget, payload: { state: 'error', error: entry.error } });
    }
    // What the answer shows to have nothing to draw is not asked for.
    left = left.filter(
      (widget) => !waiting(widget) && !unset.has(widget.options.requires ?? ''),
    );
  }
  if (!tiles.length) return null;
  const network = (source && vars[source.name]) || 'all';
  return { slug, title, tiles, vars, network };
}

/** The first candidate with something to draw; one that fails is passed over. */
export async function loadPreview(
  candidates: ReadonlyArray<Pick<DashboardRecord, 'slug' | 'title'>>,
  get: <T>(path: string) => Promise<T>,
): Promise<Preview | null> {
  for (const candidate of candidates) {
    const preview = await previewOf(candidate, get).catch(() => null);
    if (preview) return preview;
  }
  return null;
}
