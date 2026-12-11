import 'server-only';

import { HttpError, badRequest, notFound } from '../api/errors';
import { seesEverything, seesPrivate, type Audience } from '../auth/audience';
import type { Principal } from '../auth/session';
import { actorFor, recordAudit } from '../auth/audit';
import { appDb, transaction } from '../db/app';
import {
  finalizeConfig,
  parseConfig,
  parseType,
  type VisualizationConfig,
  type VisualizationType,
} from './config';
import { isImageId } from './image-bytes';
import { imagesExist, pruneImages } from './images';
import { asText } from './text';

/**
 * Visualizations, dashboards and their widgets.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const VAR_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

export type Visualization = {
  id: string;
  query: string;
  queryTitle: string;
  queryVisibility: 'private' | 'unlisted' | 'public';
  /** Its query was archived: like a private one, it is for editors only. */
  queryArchived: boolean;
  title: string;
  description: string;
  type: VisualizationType;
  config: VisualizationConfig;
  createdBy: string | null;
  updatedAt: string;
};

type VisualizationRow = {
  id: string;
  query: string;
  query_title: string;
  query_visibility: Visualization['queryVisibility'];
  query_archived: boolean;
  title: string;
  description: string;
  type: VisualizationType;
  config: VisualizationConfig;
  created_by: string | null;
  updated_at: Date;
};

const SELECT_VISUALIZATION = `
  SELECT v.id, q.slug AS query, q.title AS query_title,
         q.visibility AS query_visibility,
         q.archived_at IS NOT NULL AS query_archived,
         v.title, v.description, v.type,
         v.config, u.username AS created_by, v.updated_at
  FROM visualizations v
  JOIN queries q ON q.id = v.query_id
  LEFT JOIN users u ON u.id = v.created_by
`;

function toVisualization(row: VisualizationRow): Visualization {
  return {
    id: row.id,
    query: row.query,
    queryTitle: row.query_title,
    queryVisibility: row.query_visibility,
    queryArchived: row.query_archived,
    title: row.title,
    description: row.description,
    type: row.type,
    config: row.config,
    createdBy: row.created_by,
    updatedAt: row.updated_at.toISOString(),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function getVisualization(
  id: string,
): Promise<Visualization | null> {
  if (!UUID.test(id)) return null;
  const db = await appDb();
  const { rows } = await db.query<VisualizationRow>(
    `${SELECT_VISUALIZATION} WHERE v.id = $1 AND v.archived_at IS NULL`,
    [id],
  );
  return rows[0] ? toVisualization(rows[0]) : null;
}

export async function listVisualizations(filter: {
  query?: string;
  audience: Audience;
}): Promise<Visualization[]> {
  const db = await appDb();
  const conditions = ['v.archived_at IS NULL', 'q.archived_at IS NULL'];
  const values: unknown[] = [];
  if (filter.query) {
    values.push(filter.query);
    conditions.push(`q.slug = $${values.length}`);
  }
  if (!seesPrivate(filter.audience)) {
    conditions.push(`q.visibility <> 'private'`);
  }
  const { rows } = await db.query<VisualizationRow>(
    `${SELECT_VISUALIZATION} WHERE ${conditions.join(' AND ')}
     ORDER BY q.slug, v.created_at`,
    values,
  );
  return rows.map(toVisualization);
}

function title(input: unknown, required: boolean): string | undefined {
  if (input === undefined && !required) return undefined;
  if (typeof input !== 'string' || !input.trim()) {
    throw badRequest('title is required');
  }
  return input.trim().slice(0, 200);
}

function description(input: unknown): string | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== 'string')
    throw badRequest('description must be a string');
  return input.slice(0, 2_000);
}

export async function createVisualization(
  querySlug: string,
  input: Record<string, unknown>,
  principal: Principal,
): Promise<Visualization> {
  const db = await appDb();
  const { rows: queries } = await db.query<{ id: string; kind: string }>(
    'SELECT id, kind FROM queries WHERE slug = $1 AND archived_at IS NULL',
    [querySlug],
  );
  const query = queries[0];
  if (!query) throw notFound(`No query "${querySlug}"`);
  if (query.kind !== 'query') {
    throw badRequest('A fragment has no stored result to visualize');
  }
  const type = parseType(input.type);
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO visualizations (query_id, title, description, type, config, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      query.id,
      title(input.title, true),
      description(input.description) ?? '',
      type,
      JSON.stringify(finalizeConfig(type, parseConfig(input.config))),
      principal.userId,
    ],
  );
  const created = await getVisualization(rows[0].id);
  if (!created) throw new Error('visualization vanished after insert');
  return created;
}

export async function updateVisualization(
  id: string,
  input: Record<string, unknown>,
): Promise<Visualization> {
  const sets: string[] = [];
  const values: unknown[] = [id];
  const set = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  const newTitle = title(input.title, false);
  if (newTitle !== undefined) set('title', newTitle);
  const newDescription = description(input.description);
  if (newDescription !== undefined) set('description', newDescription);
  if (!UUID.test(id)) throw notFound('No such visualization');
  const db = await appDb();
  const type = input.type !== undefined ? parseType(input.type) : undefined;
  if (type) set('type', type);
  if (input.config !== undefined) {
    // A builder compiles for the chart's type: the new one, or the stored one.
    const kind =
      type ??
      (
        await db.query<{ type: VisualizationType }>(
          'SELECT type FROM visualizations WHERE id = $1',
          [id],
        )
      ).rows[0]?.type ??
      'table';
    set(
      'config',
      JSON.stringify(finalizeConfig(kind, parseConfig(input.config))),
    );
  }
  if (!sets.length) throw badRequest('Nothing to update');
  const { rowCount } = await db.query(
    `UPDATE visualizations SET ${sets.join(', ')}, updated_at = now()
     WHERE id = $1 AND archived_at IS NULL`,
    values,
  );
  if (!rowCount) throw notFound('No such visualization');
  const updated = await getVisualization(id);
  if (!updated) throw new Error('visualization vanished after update');
  return updated;
}

/**
 * Archives a visualization and takes it off every dashboard showing it: a
 * widget pointing at an archived chart would only render an error.
 */
export async function archiveVisualization(id: string): Promise<void> {
  if (!UUID.test(id)) throw notFound('No such visualization');
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE visualizations SET archived_at = now() WHERE id = $1 AND archived_at IS NULL`,
      [id],
    );
    if (!rowCount) throw notFound('No such visualization');
    await client.query(
      'DELETE FROM dashboard_widgets WHERE visualization_id = $1',
      [id],
    );
  });
}

/* Dashboards. */

export type VariableType = 'range' | 'network' | 'text' | 'select';

export type Variable = {
  name: string;
  label: string;
  type: VariableType;
  default?: string;
  /** For `range` and `select`: the choices, e.g. 7d, 30d, 90d, all. */
  options?: string[];
  /** Display names for some options, e.g. 31d → "Last 30 days". */
  labels?: Record<string, string>;
  /**
   * For the data source variable: whether viewers may pick every source at
   * once, their rows stacked. Absent means yes; dashboards made before the
   * choice existed all offered it.
   */
  stack?: boolean;
  /** Bind a network variable to its default and hide its selector. */
  fixed?: boolean;
  /** Allowed data-source IDs; absent means every configured source. */
  networks?: string[];
  /** Show the variable label in the dashboard controls (default: true). */
  showLabel?: boolean;
  /** Leave the variable out of the dashboard controls; its value still applies. */
  hidden?: boolean;
  /** Normalize text selections, including URL and drill-down values. */
  lowercase?: boolean;
  /**
   * For `text`: suggest values from a column of a query's stored result.
   * Typing any other value stays possible.
   */
  source?: VariableSource;
};

/** Where a text variable's suggestions come from. */
export type VariableSource = {
  /** Slug of the query whose stored result is read. */
  query: string;
  /** The column holding the values. */
  value: string;
  /** The column holding a name to show beside each value. */
  label?: string;
};

export type WidgetOptions = {
  layout?: { column: number; row: number; unit?: 'cells'; rows?: number };
  textStyle?: 'plain' | 'card';
  title?: string;
  /**
   * Clicking a row or bar sets `var` to that row's `column`, on this dashboard
   * or — with `dashboard` — on another one.
   */
  link?: { column: string; var: string; dashboard?: string };
  /** Shown only while this variable has a value. */
  requires?: string;
  /** The caption under a section heading or text block. */
  note?: string;
  /** An image tile: what the picture shows, for readers who cannot see it. */
  alt?: string;
  /** An image tile: whole picture inside the tile, or fill the tile and crop. */
  fit?: 'contain' | 'cover';
};

export type Widget = {
  id: string;
  kind: 'visualization' | 'text' | 'image';
  visualization: Visualization | null;
  /** The text of a text tile; the id of the picture of an image tile. */
  text: string;
  /** Columns of the 12-column grid, 1 to 12. */
  width: number;
  height: number;
  options: WidgetOptions;
};

export type Dashboard = {
  id: string;
  slug: string;
  title: string;
  description: string;
  visibility: 'private' | 'unlisted' | 'public';
  variables: Variable[];
  createdBy: string | null;
  updatedAt: string;
  archivedAt: string | null;
  widgets: Widget[];
};

export function parseVariableSource(raw: unknown, where: string): VariableSource {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw badRequest(`${where} must be an object`);
  const entry = raw as Record<string, unknown>;
  const field = (key: string, required: boolean): string | undefined => {
    const value = entry[key];
    if (value === undefined || value === null || value === '') {
      if (required) throw badRequest(`${where}.${key} is required`);
      return undefined;
    }
    if (typeof value !== 'string' || !value.trim() || value.length > 100)
      throw badRequest(`${where}.${key} must be a short text`);
    return value.trim();
  };
  const query = field('query', true)!;
  if (!SLUG.test(query))
    throw badRequest(`${where}.query must be a query slug`);
  const source: VariableSource = { query, value: field('value', true)! };
  const label = field('label', false);
  if (label) source.label = label;
  return source;
}

export function parseVariables(input: unknown): Variable[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw badRequest('variables must be a list');
  const seen = new Set<string>();
  return input.map((raw, index) => {
    const where = `variables[${index}]`;
    if (typeof raw !== 'object' || raw === null)
      throw badRequest(`${where} must be an object`);
    const entry = raw as Record<string, unknown>;
    const name = asText(entry.name ?? '');
    if (!VAR_NAME.test(name))
      throw badRequest(`${where}.name must be lowercase letters, digits or _`);
    if (seen.has(name))
      throw badRequest(`Variable "${name}" is declared twice`);
    seen.add(name);
    const type = entry.type as VariableType;
    if (!['range', 'network', 'text', 'select'].includes(type)) {
      throw badRequest(`${where}.type must be range, network, text or select`);
    }
    const variable: Variable = {
      name,
      label:
        typeof entry.label === 'string' && entry.label.trim()
          ? entry.label.trim().slice(0, 60)
          : name,
      type,
    };
    if (entry.showLabel !== undefined && typeof entry.showLabel !== 'boolean')
      throw badRequest(`${where}.showLabel must be a boolean`);
    if (entry.showLabel === false) variable.showLabel = false;
    if (entry.hidden !== undefined && typeof entry.hidden !== 'boolean')
      throw badRequest(`${where}.hidden must be a boolean`);
    if (entry.hidden === true) variable.hidden = true;
    if (entry.lowercase !== undefined && typeof entry.lowercase !== 'boolean')
      throw badRequest(`${where}.lowercase must be a boolean`);
    if (entry.lowercase === true) {
      if (type !== 'text') throw badRequest(`${where}.lowercase is only available for text variables`);
      variable.lowercase = true;
    }
    if (entry.source !== undefined && entry.source !== null) {
      if (type !== 'text')
        throw badRequest(`${where}.source is only available for text variables`);
      variable.source = parseVariableSource(entry.source, `${where}.source`);
    }
    if (
      entry.default !== undefined &&
      entry.default !== null &&
      entry.default !== ''
    ) {
      variable.default = asText(entry.default).slice(0, 200);
    }
    if (type === 'network' && entry.stack === false) variable.stack = false;
    if (type === 'network' && entry.networks !== undefined) {
      if (!Array.isArray(entry.networks) || !entry.networks.length || entry.networks.length > 100 || entry.networks.some((id) => typeof id !== 'string' || !id.trim() || id === 'all'))
        throw badRequest(`${where}.networks must contain at least one data-source ID`);
      variable.networks = [...new Set(entry.networks.map((id: string) => id.trim()))];
      if (variable.default && variable.default !== 'all' && !variable.networks.includes(variable.default))
        throw badRequest(`${where}.default must be one of its allowed data sources`);
    }
    if (type === 'network' && entry.fixed === true) {
      if (!variable.default || variable.default === 'all')
        throw badRequest(`${where}.default must name a data source when fixed`);
      variable.fixed = true;
    }
    if (type === 'range' || type === 'select') {
      const options = Array.isArray(entry.options)
        ? entry.options.map(String).filter(Boolean)
        : type === 'range'
          ? ['7d', '30d', '90d', 'all']
          : [];
      if (!options.length)
        throw badRequest(`${where}.options are required for a select`);
      variable.options = options.slice(0, 20);
      if (typeof entry.labels === 'object' && entry.labels !== null) {
        const labels: Record<string, string> = {};
        for (const [option, label] of Object.entries(
          entry.labels as Record<string, unknown>,
        )) {
          if (variable.options.includes(option) && typeof label === 'string')
            if (label.trim()) labels[option] = label.trim().slice(0, 40);
        }
        if (Object.keys(labels).length) variable.labels = labels;
      }
    }
    return variable;
  });
}

type DashboardRow = {
  id: string;
  slug: string;
  title: string;
  description: string;
  visibility: Dashboard['visibility'];
  variables: Variable[];
  created_by: string | null;
  updated_at: Date;
  archived_at: Date | null;
};

const SELECT_DASHBOARD = `
  SELECT d.id, d.slug, d.title, d.description, d.visibility, d.variables,
         u.username AS created_by, d.updated_at, d.archived_at
  FROM dashboards d LEFT JOIN users u ON u.id = d.created_by
`;

async function widgetsOf(dashboardId: string): Promise<Widget[]> {
  const db = await appDb();
  const { rows } = await db.query<{
    id: string;
    kind: Widget['kind'];
    visualization_id: string | null;
    text: string;
    width: Widget['width'];
    height: number;
    options: WidgetOptions;
  }>(
    `SELECT id, kind, visualization_id, text, width, height, options
     FROM dashboard_widgets WHERE dashboard_id = $1 ORDER BY position`,
    [dashboardId],
  );
  const ids = rows.flatMap((row) =>
    row.visualization_id ? [row.visualization_id] : [],
  );
  const visualizations = new Map<string, Visualization>();
  if (ids.length) {
    const { rows: found } = await db.query<VisualizationRow>(
      `${SELECT_VISUALIZATION} WHERE v.id = ANY ($1) AND v.archived_at IS NULL`,
      [ids],
    );
    for (const row of found) visualizations.set(row.id, toVisualization(row));
  }
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    visualization: row.visualization_id
      ? (visualizations.get(row.visualization_id) ?? null)
      : null,
    text: row.text,
    width: row.width,
    height: row.height,
    options: row.options,
  }));
}

export async function getDashboard(slug: string): Promise<Dashboard | null> {
  const db = await appDb();
  const { rows } = await db.query<DashboardRow>(
    `${SELECT_DASHBOARD} WHERE d.slug = $1`,
    [slug],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    visibility: row.visibility,
    variables: row.variables,
    createdBy: row.created_by,
    updatedAt: row.updated_at.toISOString(),
    archivedAt: row.archived_at?.toISOString() ?? null,
    widgets: await widgetsOf(row.id),
  };
}

/**
 * Whether this audience may see what a chart shows, wherever the chart is
 * placed: an editor always; a member unless its query is archived; the public
 * not when its query is private or archived.
 */
export function readableChart(
  visualization: Visualization,
  audience: Audience,
): boolean {
  if (seesEverything(audience)) return true;
  if (visualization.queryArchived) return false;
  return seesPrivate(audience) || visualization.queryVisibility !== 'private';
}

/**
 * A dashboard as a reader sees it. A chart whose query they may not read
 * keeps its place, size and title, so the layout is the one its editors made,
 * but nothing that would tell what it computes: no query, no config, no SQL.
 * Its data answers `private` (dashboard-data.ts).
 */
export function forReader(dashboard: Dashboard, audience: Audience): Dashboard {
  return {
    ...dashboard,
    widgets: dashboard.widgets.map((widget) =>
      widget.visualization && !readableChart(widget.visualization, audience)
        ? {
            ...widget,
            visualization: {
              id: widget.visualization.id,
              query: '',
              queryTitle: '',
              queryVisibility: 'private',
              queryArchived: false,
              title: widget.visualization.title,
              description: '',
              type: widget.visualization.type,
              config: { steps: [], encoding: {}, options: {} },
              createdBy: null,
              updatedAt: widget.visualization.updatedAt,
            },
          }
        : widget,
    ),
  };
}

export async function requireDashboard(
  slug: string,
  audience: Audience,
): Promise<Dashboard> {
  const dashboard = await getDashboard(slug);
  if (
    !dashboard ||
    (!seesEverything(audience) && dashboard.archivedAt) ||
    (!seesPrivate(audience) && dashboard.visibility === 'private')
  ) {
    throw notFound(`No dashboard "${slug}"`);
  }
  return dashboard;
}

export type DashboardSummary = Omit<Dashboard, 'widgets'> & {
  folderId: string | null;
  /** Charts on it, headings not counted. */
  charts: number;
};

export async function listDashboards(
  audience: Audience,
): Promise<DashboardSummary[]> {
  const db = await appDb();
  const { rows } = await db.query<
    DashboardRow & { charts: number; folder_id: string | null }
  >(
    `SELECT d.id, d.slug, d.title, d.description, d.visibility, d.variables,
            u.username AS created_by, d.updated_at, d.archived_at, d.folder_id,
            (SELECT count(*)::int FROM dashboard_widgets w
             WHERE w.dashboard_id = d.id AND w.kind = 'visualization') AS charts
     FROM dashboards d LEFT JOIN users u ON u.id = d.created_by
     WHERE d.archived_at IS NULL
     ${seesPrivate(audience) ? '' : `AND d.visibility = 'public'`}
     ORDER BY d.title, d.updated_at DESC`,
  );
  return rows.map((row) => ({
    folderId: row.folder_id,
    charts: row.charts,
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    visibility: row.visibility,
    variables: row.variables,
    createdBy: row.created_by,
    updatedAt: row.updated_at.toISOString(),
    archivedAt: null,
  }));
}

/**
 * The dashboards that show at least one chart of this query: how many, which,
 * and the variables each offers — what the chart editor borrows its windows
 * from.
 */
export async function dashboardsShowing(
  query: string,
  audience: Audience,
): Promise<
  Array<{
    slug: string;
    title: string;
    charts: number;
    variables: Variable[];
    chartIds: string[];
  }>
> {
  const db = await appDb();
  const { rows } = await db.query<{
    slug: string;
    title: string;
    charts: number;
    variables: Variable[];
    chart_ids: string[];
  }>(
    `SELECT d.slug, d.title, d.variables,
            count(DISTINCT w.visualization_id)::int AS charts,
            array_agg(DISTINCT w.visualization_id::text) AS chart_ids
     FROM dashboards d
     JOIN dashboard_widgets w ON w.dashboard_id = d.id
     JOIN visualizations v ON v.id = w.visualization_id
     JOIN queries q ON q.id = v.query_id
     WHERE q.slug = $1 AND d.archived_at IS NULL AND v.archived_at IS NULL
     ${seesPrivate(audience) ? '' : `AND d.visibility = 'public'`}
     GROUP BY d.slug, d.title, d.variables
     ORDER BY d.title`,
    [query],
  );
  return rows.map((row) => ({
    slug: row.slug,
    title: row.title,
    charts: row.charts,
    variables: row.variables,
    chartIds: row.chart_ids,
  }));
}

function visibility(input: unknown): Dashboard['visibility'] | undefined {
  if (input === undefined) return undefined;
  if (!['private', 'unlisted', 'public'].includes(input as string)) {
    throw badRequest('visibility must be private, unlisted or public');
  }
  return input as Dashboard['visibility'];
}

export async function createDashboard(
  input: Record<string, unknown>,
  principal: Principal,
): Promise<Dashboard> {
  const slug = asText(input.slug ?? '');
  if (!SLUG.test(slug))
    throw badRequest('slug must be lowercase letters, digits and dashes');
  const db = await appDb();
  try {
    await db.query(
      `INSERT INTO dashboards (slug, title, description, visibility, variables, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        slug,
        title(input.title, true),
        description(input.description) ?? '',
        visibility(input.visibility) ?? 'private',
        JSON.stringify(
          input.variables === undefined
            ? parseVariables([
                {
                  name: 'range',
                  label: 'Range',
                  type: 'range',
                  default: '30d',
                },
                {
                  name: 'network',
                  label: 'Data source',
                  type: 'network',
                  default: 'all',
                },
              ])
            : parseVariables(input.variables),
        ),
        principal.userId,
      ],
    );
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new HttpError(
        409,
        `A dashboard with slug "${slug}" already exists`,
      );
    }
    throw error;
  }
  const created = await getDashboard(slug);
  if (!created) throw new Error('dashboard vanished after insert');
  return created;
}

export async function updateDashboard(
  slug: string,
  input: Record<string, unknown>,
  principal: Principal,
): Promise<Dashboard> {
  const sets: string[] = [];
  const values: unknown[] = [slug];
  const set = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  const newTitle = title(input.title, false);
  if (newTitle !== undefined) set('title', newTitle);
  const newDescription = description(input.description);
  if (newDescription !== undefined) set('description', newDescription);
  const newVisibility = visibility(input.visibility);
  if (newVisibility) set('visibility', newVisibility);
  if (input.variables !== undefined) {
    set('variables', JSON.stringify(parseVariables(input.variables)));
  }
  if (!sets.length) throw badRequest('Nothing to update');
  await transaction(async (client) => {
    // Who can read a dashboard is worth a trace: the entry is written with
    // the change, and only when the visibility really changes.
    const { rows: before } = await client.query<{ visibility: string }>(
      'SELECT visibility FROM dashboards WHERE slug = $1 AND archived_at IS NULL FOR UPDATE',
      [slug],
    );
    if (!before[0]) throw notFound(`No dashboard "${slug}"`);
    await client.query(
      `UPDATE dashboards SET ${sets.join(', ')}, updated_at = now()
       WHERE slug = $1 AND archived_at IS NULL`,
      values,
    );
    if (newVisibility && newVisibility !== before[0].visibility) {
      await recordAudit(client, actorFor(principal), 'dashboard.visibility', slug, {
        from: before[0].visibility,
        to: newVisibility,
      });
    }
  });
  const updated = await getDashboard(slug);
  if (!updated) throw new Error('dashboard vanished after update');
  return updated;
}

export async function archiveDashboard(slug: string): Promise<void> {
  const db = await appDb();
  const { rowCount } = await db.query(
    `UPDATE dashboards SET archived_at = now() WHERE slug = $1 AND archived_at IS NULL`,
    [slug],
  );
  if (!rowCount) throw notFound(`No dashboard "${slug}"`);
}

export function parseWidgetOptions(input: unknown, where: string): WidgetOptions {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw badRequest(`${where}.options must be an object`);
  }
  const raw = input as Record<string, unknown>;
  const options: WidgetOptions = {};
  if (raw.textStyle !== undefined) {
    if (raw.textStyle !== 'plain' && raw.textStyle !== 'card')
      throw badRequest(`${where}.options.textStyle must be plain or card`);
    options.textStyle = raw.textStyle;
  }
  if (raw.layout !== undefined) {
    const layout = raw.layout as Record<string, unknown> | null;
    if (
      !layout ||
      !Number.isInteger(layout.column) ||
      !Number.isInteger(layout.row) ||
      Number(layout.column) < 0 ||
      Number(layout.column) > 11 ||
      Number(layout.row) < 0 ||
      Number(layout.row) > 100000
    )
      throw badRequest(
        `${where}.options.layout must have a valid column and row`,
      );
    if (layout.unit !== undefined && layout.unit !== 'cells')
      throw badRequest(`${where}.options.layout.unit must be cells`);
    if (
      layout.rows !== undefined &&
      (layout.unit !== 'cells' ||
        !Number.isInteger(layout.rows) ||
        Number(layout.rows) < 1 ||
        Number(layout.rows) > 10000)
    )
      throw badRequest(
        `${where}.options.layout.rows must be a positive grid-cell count`,
      );
    options.layout = {
      column: Number(layout.column),
      row: Number(layout.row),
      ...(layout.unit === 'cells' ? { unit: 'cells' as const } : {}),
      ...(layout.rows === undefined ? {} : { rows: Number(layout.rows) }),
    };
  }
  if (typeof raw.title === 'string' && raw.title.trim())
    options.title = raw.title.trim().slice(0, 200);
  if (typeof raw.note === 'string' && raw.note.trim())
    options.note = raw.note.trim().slice(0, 2_000);
  if (typeof raw.alt === 'string' && raw.alt.trim())
    options.alt = raw.alt.trim().slice(0, 500);
  if (raw.fit !== undefined) {
    if (raw.fit !== 'contain' && raw.fit !== 'cover')
      throw badRequest(`${where}.options.fit must be contain or cover`);
    options.fit = raw.fit;
  }
  if (typeof raw.requires === 'string' && raw.requires) {
    if (!VAR_NAME.test(raw.requires))
      throw badRequest(`${where}.options.requires is not a variable name`);
    options.requires = raw.requires;
  }
  if (raw.link !== undefined && raw.link !== null) {
    const link = raw.link as Record<string, unknown>;
    if (
      typeof link.column !== 'string' ||
      !link.column ||
      typeof link.var !== 'string' ||
      !VAR_NAME.test(link.var)
    ) {
      throw badRequest(`${where}.options.link needs a column and a variable`);
    }
    options.link = { column: link.column, var: link.var };
    if (typeof link.dashboard === 'string' && link.dashboard) {
      if (!SLUG.test(link.dashboard))
        throw badRequest(`${where}.options.link.dashboard is not a slug`);
      options.link.dashboard = link.dashboard;
    }
  }
  return options;
}

/**
 * Replaces a dashboard's widgets with the given list, in that order.
 *
 * The editor saves the whole layout at once — reordering, resizing, adding —
 * so one call that states the full arrangement is simpler and cannot leave
 * the positions half-updated.
 */
export async function replaceWidgets(
  slug: string,
  input: unknown,
): Promise<Dashboard> {
  if (!Array.isArray(input)) throw badRequest('widgets must be a list');
  if (input.length > 100) throw badRequest('At most 100 widgets');
  const widgets = input.map((raw, index) => {
    const where = `widgets[${index}]`;
    if (typeof raw !== 'object' || raw === null)
      throw badRequest(`${where} must be an object`);
    const entry = raw as Record<string, unknown>;
    const kind = entry.kind;
    if (kind !== 'visualization' && kind !== 'text' && kind !== 'image') {
      throw badRequest(`${where}.kind must be visualization, text or image`);
    }
    const width = Number(entry.width ?? 6);
    if (!Number.isInteger(width) || width < 1 || width > 12) {
      throw badRequest(`${where}.width must be a whole number from 1 to 12`);
    }
    const height = Number(entry.height ?? 260);
    if (!Number.isInteger(height) || height < 80 || height > 1_200) {
      throw badRequest(`${where}.height must be from 80 to 1200`);
    }
    const visualization =
      kind === 'visualization' ? asText(entry.visualization ?? '') : null;
    if (kind === 'visualization' && !UUID.test(visualization ?? '')) {
      throw badRequest(`${where}.visualization must be a visualization id`);
    }
    const text =
      kind === 'text'
        ? asText(entry.text ?? '').slice(0, 5_000)
        : kind === 'image'
          ? asText(entry.text ?? '')
          : '';
    if (kind === 'image' && !isImageId(text))
      throw badRequest(`${where}.text must be an image id`);
    const options = parseWidgetOptions(entry.options, where);
    if (
      options.layout &&
      options.layout.column + (kind === 'text' && !options.textStyle ? 12 : width) > 12
    )
      throw badRequest(`${where}.options.layout extends beyond the grid`);
    return {
      kind,
      visualization,
      text,
      width,
      height,
      options,
    };
  });

  await transaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM dashboards WHERE slug = $1 AND archived_at IS NULL FOR UPDATE',
      [slug],
    );
    const dashboard = rows[0];
    if (!dashboard) throw notFound(`No dashboard "${slug}"`);
    const ids = widgets.flatMap((widget) =>
      widget.visualization ? [widget.visualization] : [],
    );
    if (ids.length) {
      const { rows: known } = await client.query<{ id: string }>(
        'SELECT id FROM visualizations WHERE id = ANY ($1) AND archived_at IS NULL',
        [ids],
      );
      const found = new Set(known.map((row) => row.id));
      const missing = ids.find((id) => !found.has(id));
      if (missing) throw badRequest(`No visualization ${missing}`);
    }
    const pictures = widgets.flatMap((widget) =>
      widget.kind === 'image' ? [widget.text] : [],
    );
    if (pictures.length) {
      const found = await imagesExist(pictures);
      const missing = pictures.find((id) => !found.has(id));
      if (missing) throw badRequest(`No image ${missing}`);
    }
    await client.query(
      'DELETE FROM dashboard_widgets WHERE dashboard_id = $1',
      [dashboard.id],
    );
    for (const [position, widget] of widgets.entries()) {
      await client.query(
        `INSERT INTO dashboard_widgets
           (dashboard_id, position, kind, visualization_id, text, width, height, options)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          dashboard.id,
          position,
          widget.kind,
          widget.visualization,
          widget.text,
          widget.width,
          widget.height,
          JSON.stringify(widget.options),
        ],
      );
    }
    await client.query(
      'UPDATE dashboards SET updated_at = now() WHERE id = $1',
      [dashboard.id],
    );
  });
  // Uploads that no dashboard shows any more go with the next save.
  await pruneImages().catch((error: unknown) =>
    console.error('Could not prune unused images', error),
  );
  const updated = await getDashboard(slug);
  if (!updated) throw new Error('dashboard vanished after update');
  return updated;
}
