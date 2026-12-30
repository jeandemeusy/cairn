import 'server-only';

import { notFound } from '../api/errors';
import { appDb } from '../db/app';
import { builtinFragment } from '../query/builtin';
import { getQuery } from '../query/store';
import { getDashboard, type Dashboard } from '../viz/store';
import {
  BUNDLE_FORMAT,
  BUNDLE_VERSION,
  fragmentsNamed,
  listsNamed,
  type Bundle,
  type BundleList,
  type BundleChart,
  type BundleDashboard,
  type BundleQuery,
} from './format';

/**
 * The dashboards a widget leads to: the target of its row link, and those that
 * table column links point at (`/dashboards/<slug>?…`).
 */
function linkedDashboards(widget: Dashboard['widgets'][number]): string[] {
  const targets = new Set<string>();
  const row = widget.options.link?.dashboard;
  if (row) targets.add(row);
  const columns = widget.visualization?.config.options?.tableColumns ?? {};
  for (const column of Object.values(columns)) {
    const slug = column.link?.match(/^\/dashboards\/([^/?#]+)/)?.[1];
    if (slug) targets.add(slug);
  }
  return [...targets];
}

/**
 * The installed bundle a dashboard came from, and that bundle's dashboards. Its
 * name is what an import recognises it by. The title and description are null
 * for one installed before they were recorded.
 */
async function bundleOf(slug: string): Promise<
  | {
      name: string;
      title: string | null;
      description: string | null;
      dashboards: string[];
    }
  | undefined
> {
  const { rows } = await (
    await appDb()
  ).query<{
    name: string;
    title: string | null;
    description: string | null;
    dashboards: string[];
  }>(
    `SELECT s.name, s.title, s.description,
            array_agg(d.slug ORDER BY d.slug) AS dashboards
     FROM bundle_sources s
     JOIN dashboards d ON d.bundle = s.name AND d.archived_at IS NULL
     WHERE s.name = (SELECT bundle FROM dashboards WHERE slug = $1)
     GROUP BY s.name`,
    [slug],
  );
  return rows[0];
}

/**
 * A dashboard as a bundle: the dashboard, every dashboard its charts link to,
 * by a row link or a table column link (a drill-down is useless without its
 * target), the others of the bundle it was imported from, whose name the export
 * keeps, the charts on them, the queries behind the charts and, recursively,
 * the fragments those queries inline — fragments first, so an import can create them in order.
 */
export async function exportDashboard(slug: string): Promise<Bundle> {
  const main = await getDashboard(slug);
  if (!main || main.archivedAt) throw notFound(`No dashboard "${slug}"`);

  // The dashboard and those its widgets link to, transitively, then the rest
  // of its bundle and what those link to.
  const from = await bundleOf(slug);
  const rest = [...(from?.dashboards ?? [])];
  const dashboards: Dashboard[] = [];
  const pending = [main];
  const seen = new Set<string>();
  while (pending.length || rest.length) {
    if (!pending.length) {
      const next = rest.shift()!;
      const other = seen.has(next) ? null : await getDashboard(next);
      if (other) pending.push(other);
      continue;
    }
    const dashboard = pending.shift()!;
    if (seen.has(dashboard.slug)) continue;
    seen.add(dashboard.slug);
    dashboards.push(dashboard);
    for (const widget of dashboard.widgets) {
      for (const target of linkedDashboards(widget)) {
        if (seen.has(target)) continue;
        const linked = await getDashboard(target);
        if (linked && !linked.archivedAt) pending.push(linked);
      }
    }
  }

  // Charts keep the key a previous import gave them; new ones use their id,
  // which is just as stable from one export to the next.
  const db = await appDb();
  const ids = dashboards.flatMap((dashboard) =>
    dashboard.widgets.flatMap((widget) =>
      widget.visualization ? [widget.visualization.id] : [],
    ),
  );
  const { rows } = await db.query<{ id: string; seed_key: string | null }>(
    'SELECT id, seed_key FROM visualizations WHERE id = ANY($1::uuid[])',
    [ids],
  );
  const keyOf = new Map(rows.map((row) => [row.id, row.seed_key ?? row.id]));

  const charts = new Map<string, BundleChart>();
  for (const dashboard of dashboards) {
    for (const widget of dashboard.widgets) {
      const chart = widget.visualization;
      if (!chart || charts.has(chart.id)) continue;
      charts.set(chart.id, {
        key: keyOf.get(chart.id) ?? chart.id,
        query: chart.query,
        title: chart.title,
        description: chart.description,
        type: chart.type,
        config: chart.config,
      });
    }
  }

  // The queries, then every fragment they reach, ordered so each comes after
  // what it inlines.
  const queries = new Map<string, BundleQuery>();
  const order: string[] = [];
  const visit = async (name: string, trail: Set<string>) => {
    if (queries.has(name) || trail.has(name)) return;
    const query = await getQuery(name);
    if (!query?.current) return;
    // An archived copy of a built-in is not what the queries here read: they
    // read the built-in, which every Cairn has.
    if (query.archivedAt && builtinFragment(name)) return;
    trail.add(name);
    for (const fragment of fragmentsNamed(query.current.sql))
      await visit(fragment, trail);
    trail.delete(name);
    queries.set(name, {
      slug: query.slug,
      title: query.title,
      description: query.description,
      kind: query.kind,
      sql: query.current.sql,
      parameters: query.current.parameters,
      refreshSeconds: query.refreshSeconds,
      rowLimit: query.rowLimit,
      ...(query.networks ? { networks: query.networks } : {}),
      combine: query.combine === 'hidden' ? 'hidden' : 'concat',
      timeoutSeconds: query.timeoutSeconds,
    });
    order.push(name);
  };
  for (const chart of charts.values()) await visit(chart.query, new Set());
  // A variable that takes its options from a query brings that query along.
  for (const dashboard of dashboards)
    for (const variable of dashboard.variables)
      if (variable.source) await visit(variable.source.query, new Set());

  // The lists those queries read, as definitions: their values are this
  // Cairn's own (its exits, its accounts) and stay here.
  const listNames = [
    ...new Set([...queries.values()].flatMap((query) => listsNamed(query.sql))),
  ];
  const { rows: listRows } = await db.query<BundleList>(
    'SELECT name, type, description FROM lists WHERE name = ANY($1::text[]) ORDER BY name',
    [listNames],
  );

  // The pictures of image tiles travel inside the bundle.
  const pictureIds = [
    ...new Set(
      dashboards.flatMap((dashboard) =>
        dashboard.widgets.flatMap((widget) =>
          widget.kind === 'image' ? [widget.text] : [],
        ),
      ),
    ),
  ];
  const pictures = new Map<string, { contentType: string; data: string }>();
  if (pictureIds.length) {
    const { rows: stored } = await db.query<{
      id: string;
      content_type: string;
      data: Buffer;
    }>('SELECT id, content_type, data FROM images WHERE id = ANY ($1)', [
      pictureIds,
    ]);
    for (const row of stored)
      pictures.set(row.id, {
        contentType: row.content_type,
        data: row.data.toString('base64'),
      });
  }

  const exported: BundleDashboard[] = dashboards.map((dashboard) => ({
    slug: dashboard.slug,
    title: dashboard.title,
    description: dashboard.description,
    visibility: dashboard.visibility,
    // A source whose query is gone is dropped: the bundle must stay importable.
    variables: dashboard.variables.map(({ source, ...variable }) =>
      source && !queries.has(source.query) ? variable : { ...variable, source },
    ),
    ...(dashboard.firstTab ? { firstTab: dashboard.firstTab } : {}),
    ...(dashboard.refreshSeconds
      ? { refreshSeconds: dashboard.refreshSeconds }
      : {}),
    widgets: dashboard.widgets.map((widget) =>
      widget.kind === 'visualization' && widget.visualization
        ? {
            kind: 'visualization' as const,
            chart:
              keyOf.get(widget.visualization.id) ?? widget.visualization.id,
            width: widget.width,
            height: widget.height,
            options: widget.options,
          }
        : widget.kind === 'image'
          ? {
              kind: 'image' as const,
              image: pictures.get(widget.text) ?? { contentType: '', data: '' },
              width: widget.width,
              height: widget.height,
              options: widget.options,
            }
          : {
            kind: 'text' as const,
            text: widget.text,
            width: widget.width,
            height: widget.height,
            options: widget.options,
          },
    ),
  }));

  return {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    name: from?.name ?? main.slug,
    title: from?.title ?? main.title,
    description: from?.description ?? main.description,
    exportedAt: new Date().toISOString(),
    lists: listRows,
    queries: order.map((name) => queries.get(name)!),
    charts: [...charts.values()],
    dashboards: exported,
  };
}
