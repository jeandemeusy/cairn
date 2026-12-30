import { variablesOf } from '@/lib/viz/config';

import type { DashboardRecord, DashboardWidget } from './api';

/** How many chart tiles Home draws of the dashboard it previews. */
export const PREVIEW_TILES = 4;

/**
 * The dashboard a first visit is shown: the most recently updated one the
 * visitor may read. Signed out that is a public one only, never one that is
 * reached by its link alone.
 */
export function pickDashboard<
  T extends Pick<DashboardRecord, 'visibility' | 'updatedAt'>,
>(dashboards: ReadonlyArray<T>, signedIn: boolean): T | undefined {
  return dashboards
    .filter((dashboard) => signedIn || dashboard.visibility === 'public')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

export type Preview = {
  widgets: DashboardWidget[];
  vars: Record<string, string | undefined>;
  network: string;
  sources?: string;
};

/**
 * The first chart tiles of a dashboard as it opens, on its default variables,
 * with what each chart's data is asked with. A tile with nothing to show on
 * those, hidden from the reader or waiting for a filter, is passed over.
 */
export function previewOf(
  dashboard: Pick<DashboardRecord, 'variables' | 'widgets'>,
  networks: string[],
): Preview {
  const vars: Preview['vars'] = {};
  for (const variable of dashboard.variables)
    vars[variable.name] = variable.default;

  // The data source is settled as the dashboard's own data would settle it.
  const source = dashboard.variables.find((entry) => entry.type === 'network');
  const allowed = source?.networks
    ? networks.filter((id) => source.networks!.includes(id))
    : networks;
  let network = source?.default || 'all';
  if (source && !source.fixed) {
    if (network !== 'all' && !allowed.includes(network)) network = 'all';
    if (network === 'all' && (source.stack === false || allowed.length === 1))
      network = allowed[0] ?? 'all';
  }
  if (source) vars[source.name] = network;

  const unset = (name: string) =>
    !vars[name] ||
    (name === source?.name && vars[name] === 'all' && allowed.length > 1);
  const charts = dashboard.widgets.filter(
    (widget) => widget.kind === 'visualization',
  );
  // A saved layout says where tiles are drawn; without one, they are in order.
  if (charts.every((widget) => widget.options.layout))
    charts.sort(
      (a, b) =>
        a.options.layout!.row - b.options.layout!.row ||
        a.options.layout!.column - b.options.layout!.column,
    );
  const widgets = charts
    .filter(({ visualization, options }) => {
      // A reader is sent no query for a chart they may not read.
      if (!visualization?.query) return false;
      if (options.requires && unset(options.requires)) return false;
      const reads = variablesOf(visualization.config);
      return dashboard.variables.every(
        (variable) => !reads.has(variable.name) || Boolean(vars[variable.name]),
      );
    })
    .slice(0, PREVIEW_TILES);
  return {
    widgets,
    vars,
    network,
    sources: source?.networks ? allowed.join(',') : undefined,
  };
}
