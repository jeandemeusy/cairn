import "server-only";

import type { PoolClient } from "pg";

import { HttpError, badRequest, notFound } from "../api/errors";
import { seesEverything, seesPrivate, type Audience } from "../auth/audience";
import type { Principal } from "../auth/session";
import { actorFor, recordAudit } from "../auth/audit";
import { appDb, transaction } from "../db/app";
import { refreshInterval } from "../query/interval";
import type {
  Dashboard,
  Variable,
  Widget,
  WidgetOptions,
} from "./dashboard-types";
import { SLUG, description, title } from "./fields";
import { asText } from "./text";
import { parseVariables } from "./variables";
import {
  SELECT_VISUALIZATION,
  toVisualization,
  type Visualization,
  type VisualizationRow,
} from "./visualizations";

type DashboardRow = {
  id: string;
  slug: string;
  title: string;
  description: string;
  visibility: Dashboard["visibility"];
  variables: Variable[];
  first_tab: string | null;
  refresh_seconds: number | null;
  created_by: string | null;
  updated_at: Date;
  archived_at: Date | null;
};

const SELECT_DASHBOARD = `
  SELECT d.id, d.slug, d.title, d.description, d.visibility, d.variables,
         d.first_tab, d.refresh_seconds, u.username AS created_by, d.updated_at, d.archived_at
  FROM dashboards d LEFT JOIN users u ON u.id = d.created_by
`;

async function widgetsOf(dashboardId: string): Promise<Widget[]> {
  const db = await appDb();
  const { rows } = await db.query<{
    id: string;
    kind: Widget["kind"];
    visualization_id: string | null;
    text: string;
    width: Widget["width"];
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
    firstTab: row.first_tab,
    refreshSeconds: row.refresh_seconds,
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
  return seesPrivate(audience) || visualization.queryVisibility !== "private";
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
              query: "",
              queryTitle: "",
              queryVisibility: "private",
              queryArchived: false,
              title: widget.visualization.title,
              description: "",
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
    (!seesPrivate(audience) && dashboard.visibility === "private")
  ) {
    throw notFound(`No dashboard "${slug}"`);
  }
  return dashboard;
}

export type DashboardSummary = Omit<Dashboard, "widgets"> & {
  folderId: string | null;
  /** Charts on it, headings not counted. */
  charts: number;
  /** Times it was opened in the last 30 days. Editors only. */
  opens?: number;
};

export async function listDashboards(
  audience: Audience,
): Promise<DashboardSummary[]> {
  const db = await appDb();
  const { rows } = await db.query<
    DashboardRow & {
      charts: number;
      folder_id: string | null;
      opens: number;
    }
  >(
    `SELECT d.id, d.slug, d.title, d.description, d.visibility, d.variables,
            d.first_tab, d.refresh_seconds, u.username AS created_by, d.updated_at, d.archived_at, d.folder_id,
            (SELECT count(*)::int FROM dashboard_widgets w
             WHERE w.dashboard_id = d.id AND w.kind = 'visualization') AS charts,
            (SELECT coalesce(sum(o.opens), 0)::int FROM dashboard_opens o
             WHERE o.dashboard_id = d.id AND o.day > current_date - 30) AS opens
     FROM dashboards d LEFT JOIN users u ON u.id = d.created_by
     WHERE d.archived_at IS NULL
     ${seesPrivate(audience) ? "" : `AND d.visibility = 'public'`}
     ORDER BY d.title, d.updated_at DESC`,
  );
  return rows.map((row) => ({
    folderId: row.folder_id,
    charts: row.charts,
    ...(seesEverything(audience) ? { opens: row.opens } : {}),
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    visibility: row.visibility,
    variables: row.variables,
    firstTab: row.first_tab,
    refreshSeconds: row.refresh_seconds,
    createdBy: row.created_by,
    updatedAt: row.updated_at.toISOString(),
    archivedAt: null,
  }));
}

/** Adds one to today's count of a dashboard's openings. */
export async function countOpen(dashboardId: string): Promise<void> {
  const db = await appDb();
  await db.query(
    `INSERT INTO dashboard_opens (dashboard_id, day) VALUES ($1, current_date)
     ON CONFLICT (dashboard_id, day) DO UPDATE SET opens = dashboard_opens.opens + 1`,
    [dashboardId],
  );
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
    refreshSeconds: number | null;
    chartIds: string[];
  }>
> {
  const db = await appDb();
  const { rows } = await db.query<{
    slug: string;
    title: string;
    charts: number;
    variables: Variable[];
    refresh_seconds: number | null;
    chart_ids: string[];
  }>(
    `SELECT d.slug, d.title, d.variables, d.refresh_seconds,
            count(DISTINCT w.visualization_id)::int AS charts,
            array_agg(DISTINCT w.visualization_id::text) AS chart_ids
     FROM dashboards d
     JOIN dashboard_widgets w ON w.dashboard_id = d.id
     JOIN visualizations v ON v.id = w.visualization_id
     JOIN queries q ON q.id = v.query_id
     WHERE q.slug = $1 AND d.archived_at IS NULL AND v.archived_at IS NULL
     ${seesPrivate(audience) ? "" : `AND d.visibility = 'public'`}
     GROUP BY d.slug, d.title, d.variables, d.refresh_seconds
     ORDER BY d.title`,
    [query],
  );
  return rows.map((row) => ({
    slug: row.slug,
    title: row.title,
    charts: row.charts,
    variables: row.variables,
    refreshSeconds: row.refresh_seconds,
    chartIds: row.chart_ids,
  }));
}

function visibility(input: unknown): Dashboard["visibility"] | undefined {
  if (input === undefined) return undefined;
  if (!["private", "unlisted", "public"].includes(input as string)) {
    throw badRequest("visibility must be private, unlisted or public");
  }
  return input as Dashboard["visibility"];
}

/** The name of the first tab; `null` for a dashboard read as one page. */
function firstTab(input: unknown): string | null | undefined {
  if (input === undefined || input === null) return input;
  if (typeof input !== "string" || !input.trim() || input.trim().length > 80)
    throw badRequest("firstTab must be a name of 1 to 80 characters, or null");
  return input.trim();
}

export async function createDashboard(
  input: Record<string, unknown>,
  principal: Principal,
): Promise<Dashboard> {
  const slug = asText(input.slug ?? "");
  if (!SLUG.test(slug))
    throw badRequest("slug must be lowercase letters, digits and dashes");
  const db = await appDb();
  try {
    await db.query(
      `INSERT INTO dashboards (slug, title, description, visibility, variables, created_by, first_tab, refresh_seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        slug,
        title(input.title, true),
        description(input.description) ?? "",
        visibility(input.visibility) ?? "private",
        JSON.stringify(
          input.variables === undefined
            ? parseVariables([
                {
                  name: "range",
                  label: "Range",
                  type: "range",
                  default: "30d",
                },
                {
                  name: "network",
                  label: "Data source",
                  type: "network",
                  default: "all",
                },
              ])
            : parseVariables(input.variables),
        ),
        principal.userId,
        firstTab(input.firstTab) ?? null,
        refreshInterval(input) ?? null,
      ],
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new HttpError(
        409,
        `A dashboard with slug "${slug}" already exists`,
      );
    }
    throw error;
  }
  const created = await getDashboard(slug);
  if (!created) throw new Error("dashboard vanished after insert");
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
  if (newTitle !== undefined) set("title", newTitle);
  const newDescription = description(input.description);
  if (newDescription !== undefined) set("description", newDescription);
  const newVisibility = visibility(input.visibility);
  if (newVisibility) set("visibility", newVisibility);
  if (input.variables !== undefined) {
    set("variables", JSON.stringify(parseVariables(input.variables)));
  }
  const newFirstTab = firstTab(input.firstTab);
  if (newFirstTab !== undefined) set("first_tab", newFirstTab);
  const refreshSeconds = refreshInterval(input);
  if (refreshSeconds !== undefined) set("refresh_seconds", refreshSeconds);
  if (!sets.length) throw badRequest("Nothing to update");
  await transaction(async (client) => {
    // Who can read a dashboard is worth a trace: the entry is written with
    // the change, and only when the visibility really changes.
    const { rows: before } = await client.query<{ visibility: string }>(
      "SELECT visibility FROM dashboards WHERE slug = $1 AND archived_at IS NULL FOR UPDATE",
      [slug],
    );
    if (!before[0]) throw notFound(`No dashboard "${slug}"`);
    await client.query(
      `UPDATE dashboards SET ${sets.join(", ")}, updated_at = now()
       WHERE slug = $1 AND archived_at IS NULL`,
      values,
    );
    if (newVisibility && newVisibility !== before[0].visibility) {
      await recordAudit(
        client,
        actorFor(principal),
        "dashboard.visibility",
        slug,
        {
          from: before[0].visibility,
          to: newVisibility,
        },
      );
    }
  });
  const updated = await getDashboard(slug);
  if (!updated) throw new Error("dashboard vanished after update");
  return updated;
}

export async function archiveDashboard(
  slug: string,
  within?: Pick<PoolClient, "query">,
): Promise<void> {
  const db = within ?? (await appDb());
  const { rowCount } = await db.query(
    `UPDATE dashboards SET archived_at = now() WHERE slug = $1 AND archived_at IS NULL`,
    [slug],
  );
  if (!rowCount) throw notFound(`No dashboard "${slug}"`);
}
