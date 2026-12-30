import 'server-only';

import { seesEverything, type Audience } from '../auth/audience';
import { toErrorShape, type ApiErrorShape } from './errors';
import { badRequest } from '../api/errors';
import { readerNetworks, readerShape } from '../api/reader';
import { allowedSources, restricts } from '../query/sources';
import { getQuery } from '../query/store';
import {
  networks as configuredNetworks,
  targetNetworks,
} from '../query/networks';
import { withComparison } from './compare-run';
import { runVisualization, type VisualizationData } from './run';
import {
  dashboardsShowing,
  readableChart,
  type Dashboard,
  type Variable,
  type Visualization,
} from './store';
import { isAcceptedRangeValue } from './range';
import {
  joinValues,
  MAX_VARIABLE_LENGTH,
  normalizeVariableValue,
  splitValues,
} from './variable-value';

/**
 * Everything a dashboard shows, in one call: its variables resolved against
 * the request, and each widget's data.
 *
 * Widgets run side by side and fail on their own: one broken chart renders
 * its error in place and the rest of the dashboard is unaffected, the same
 * rule the page has always followed for a query that cannot be read.
 */

export type WidgetData =
  | { id: string; state: 'ok'; data: VisualizationData }
  | { id: string; state: 'hidden' }
  /** Its query is private or archived, and the reader is not an editor. */
  | { id: string; state: 'private' }
  | { id: string; state: 'text' }
  | { id: string; state: 'error'; error: ApiErrorShape };

/** Request values over defaults, each checked against what the variable allows. */
export function resolveVariables(
  variables: Variable[],
  supplied: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const sources = configuredNetworks().map((network) => network.id);
  const out: Record<string, string | undefined> = {};
  for (const variable of variables) {
    if (variable.type === 'network' && variable.fixed) {
      out[variable.name] = variable.default;
      continue;
    }
    // Keep the original semantics for dashboards without a source restriction.
    if (variable.type === 'network' && !variable.networks) {
      let value = supplied[variable.name] || variable.default;
      if (value !== undefined && value !== 'all' && !sources.includes(value))
        value = 'all';
      if (value === 'all' && variable.stack === false && sources.length > 1)
        value = sources[0];
      out[variable.name] = value;
      continue;
    }
    if (variable.type === 'network') {
      const allowed = variable.networks
        ? sources.filter((id) => variable.networks!.includes(id))
        : sources;
      if (!allowed.length)
        throw badRequest(
          `No allowed data sources are configured for ${variable.label}`,
        );
      const fallback =
        variable.default && allowed.includes(variable.default)
          ? variable.default
          : variable.stack !== false && allowed.length > 1
            ? 'all'
            : allowed[0];
      let value = supplied[variable.name] || variable.default || fallback;
      if (value !== 'all' && !allowed.includes(value)) value = fallback;
      if (value === 'all' && (variable.stack === false || allowed.length === 1))
        value = allowed[0];
      out[variable.name] = value;
      continue;
    }
    let value = supplied[variable.name];
    if (value === undefined || value === '') value = variable.default;
    if (variable.multiple) {
      const { options } = variable;
      const known = (given: string | undefined) =>
        joinValues(
          splitValues(given).filter((entry) => options?.includes(entry) ?? true),
        );
      out[variable.name] = normalizeVariableValue(
        variable,
        known(value) ?? known(variable.default),
      );
      continue;
    }
    if (value !== undefined) {
      if (!isAcceptedRangeValue(variable, value)) value = variable.default;
      if (variable.type === 'text') value = value?.slice(0, MAX_VARIABLE_LENGTH);
    }
    out[variable.name] = normalizeVariableValue(variable, value);
  }
  return out;
}

/**
 * The data sources a query is worth running on: those its dashboards offer.
 *
 * Each dashboard's network variable says which sources its charts read: the
 * default of a fixed one, the `networks` of a restricted one, every source
 * otherwise. A query is run on the union over the dashboards that show it, so
 * a VPN query never runs on the Gnosis source and a token query only does.
 * A query no dashboard shows keeps every source, as an editor may run it by
 * hand anywhere, and so does one whose dashboards name no configured source.
 *
 * A list on the query itself (`restriction`) wins over all of that: it is what
 * an editor said, where the dashboards only imply it.
 */
export function sourcesOffered(
  dashboards: Array<{ variables: Variable[] }>,
  configured: string[],
  restriction?: string[] | null,
): string[] {
  if (restricts(restriction, configured))
    return allowedSources(restriction, configured);
  if (!dashboards.length) return configured;
  const offered = new Set<string>();
  for (const { variables } of dashboards) {
    const variable = variables.find((entry) => entry.type === 'network');
    if (!variable) return configured;
    if (variable.fixed && variable.default) offered.add(variable.default);
    else if (variable.networks)
      variable.networks.forEach((id) => offered.add(id));
    else return configured;
  }
  // Restrictions naming sources that are not configured here, a demo or a
  // development setup, say, would leave nothing to run on: they do not apply.
  const allowed = configured.filter((id) => offered.has(id));
  return allowed.length ? allowed : configured;
}

/**
 * The sources a query may be run on by hand: `all` is those its dashboards
 * offer, and a source they do not offer is refused rather than run, so a VPN
 * query is not sent to the Gnosis source by mistake.
 */
export async function queryTargets(
  slug: string,
  network: string | null | undefined,
) {
  const offered = sourcesOffered(
    await dashboardsShowing(slug, 'editor'),
    configuredNetworks().map((entry) => entry.id),
    (await getQuery(slug))?.networks,
  );
  if (network && network !== 'all' && !offered.includes(network))
    throw badRequest(
      `"${slug}" runs on ${offered.join(', ')}, so it does not run on ${network}`,
    );
  return targetNetworks(network).filter((entry) => offered.includes(entry.id));
}

/** The network a dashboard's widgets read: its network variable, else all. */
export function networkOf(
  variables: Variable[],
  vars: Record<string, string | undefined>,
): string {
  const variable = variables.find((entry) => entry.type === 'network');
  return (variable && vars[variable.name]) || 'all';
}

/** Resolve "all" within the dashboard's allowed sources. */
export function dashboardTargets(
  variables: Variable[],
  vars: Record<string, string | undefined>,
) {
  const variable = variables.find((entry) => entry.type === 'network');
  const targets = targetNetworks(networkOf(variables, vars));
  const allowed = variable?.networks;
  const selected = allowed
    ? targets.filter((target) => allowed.includes(target.id))
    : targets;
  if (!selected.length)
    throw badRequest(
      'No allowed data sources are configured for this dashboard',
    );
  return selected;
}

/**
 * Whether a variable holds a value a widget can require. A network variable
 * on `all` counts as unset when there are several networks: a figure that
 * only makes sense for one network — its oracle price, say — is hidden from
 * the combined view.
 */
export function isSet(
  variables: Variable[],
  name: string,
  vars: Record<string, string | undefined>,
): boolean {
  const value = vars[name];
  if (!value) return false;
  const variable = variables.find((entry) => entry.name === name);
  // With a single network, `all` is that network.
  return !(
    variable?.type === 'network' &&
    value === 'all' &&
    (variable.networks
      ? configuredNetworks().filter((network) =>
          variable.networks!.includes(network.id),
        ).length
      : configuredNetworks().length) > 1
  );
}

export async function visualizationData(
  visualization: Visualization,
  network: string,
  vars: Record<string, string | undefined>,
  sources?: string[],
  /** The variables that take several values. */
  several: string[] = [],
): Promise<VisualizationData> {
  const query = await getQuery(visualization.query);
  if (!query) throw new Error(`Query ${visualization.query} vanished`);
  const targets = sources
    ? targetNetworks(network).filter((entry) => sources.includes(entry.id))
    : targetNetworks(network);
  if (!targets.length)
    throw badRequest('No matching data sources are configured');
  const run = {
    query,
    config: visualization.config,
    targets,
    vars,
    several,
    cacheKey: `${visualization.id}:${visualization.updatedAt}`,
  };
  return withComparison(await runVisualization(run), visualization.type, run);
}

export async function dashboardData(
  dashboard: Dashboard,
  supplied: Record<string, string | undefined>,
  /** Which charts the reader may see, and how much of a failure they are told. */
  audience: Audience,
  /**
   * What to read; the other widgets are not even looked at. `visualization` is
   * the first widget showing that chart, so an embedded tile gets its own data
   * and nothing of the rest. `widgets` are ids, and unknown ones are ignored.
   */
  only?: { visualization: string } | { widgets: string[] },
): Promise<{
  vars: Record<string, string | undefined>;
  widgets: WidgetData[];
}> {
  const vars = resolveVariables(dashboard.variables, supplied);
  const network = networkOf(dashboard.variables, vars);
  const several = dashboard.variables
    .filter((variable) => variable.multiple)
    .map((variable) => variable.name);
  const sources = dashboardTargets(dashboard.variables, vars).map(
    (source) => source.id,
  );
  const wanted = !only
    ? dashboard.widgets
    : 'widgets' in only
      ? dashboard.widgets.filter((widget) => only.widgets.includes(widget.id))
      : dashboard.widgets
          .filter((widget) => widget.visualization?.id === only.visualization)
          .slice(0, 1);
  const widgets = await Promise.all(
    wanted.map(async (widget): Promise<WidgetData> => {
      if (widget.kind === 'text' || widget.kind === 'image')
        return { id: widget.id, state: 'text' };
      const required = widget.options.requires;
      if (required && !isSet(dashboard.variables, required, vars)) {
        return { id: widget.id, state: 'hidden' };
      }
      if (!widget.visualization) {
        return {
          id: widget.id,
          state: 'error',
          error: { status: 404, message: 'This visualization was removed.' },
        };
      }
      // Checked before anything is computed: a private query's result is
      // never read on a reader's behalf, not even to be discarded.
      if (!readableChart(widget.visualization, audience)) {
        return { id: widget.id, state: 'private' };
      }
      try {
        const data = await visualizationData(
          widget.visualization,
          network,
          vars,
          sources,
          several,
        );
        return {
          id: widget.id,
          state: 'ok',
          // Signed out, a failed refresh says that it failed, not why.
          data: seesEverything(audience)
            ? data
            : { ...data, networks: readerNetworks(data.networks) },
        };
      } catch (error) {
        const shape = toErrorShape(error);
        return {
          id: widget.id,
          state: 'error',
          error: seesEverything(audience) ? shape : readerShape(shape),
        };
      }
    }),
  );
  return { vars, widgets };
}
