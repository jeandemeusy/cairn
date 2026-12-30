import 'server-only';

import { createHash } from 'node:crypto';

import { badRequest, HttpError } from '../api/errors';
import { actorFor, recordAudit } from '../auth/audit';
import type { Principal } from '../auth/session';
import { appDb, withAppTransaction } from '../db/app';
import {
  createQuery,
  getQuery,
  saveVersion,
  updateQuery,
} from '../query/store';
import {
  createDashboard,
  createVisualization,
  getDashboard,
  replaceWidgets,
  updateDashboard,
  updateVisualization,
} from '../viz/store';
import type { Bundle } from './format';
import { planRetirement, retire, type Kept, type Retirement } from './retire';
import {
  changesBetween,
  chartKey,
  chartState,
  dashboardState,
  hashState,
  queryState,
  sameState,
  storedChartState,
  storedDashboardState,
  storedQueryState,
  type Change,
  type State,
} from './state';
import { storeImage } from '../viz/images';

/**
 * Imports a bundle: its queries, charts and dashboards, created through the
 * same store functions the studio uses, so an imported dashboard is
 * indistinguishable from one built by hand.
 *
 * Every item is marked with the bundle's name. Importing the same bundle again
 * updates what it created: a new query version when the SQL changed, the
 * chart configs, the layout. An item with the same slug that came from
 * elsewhere is a conflict: the import refuses until it is told to replace
 * those, and the plan says which they are. A query or chart an earlier file of
 * the bundle created and this one no longer has is archived (retire.ts), unless
 * something outside still uses it. A dashboard stays, with what it shows, until
 * the import is told to archive those: a file may lack one only because it was
 * exported from another.
 *
 * A bundle is someone else's SQL, so an import is reviewed before it runs:
 *  - the plan shows every query's SQL (as a diff against what it would
 *    replace), its schedule, and which charts run SQL of their own;
 *  - the import must carry the plan's digest, so what is installed is exactly
 *    what was shown — never a file that changed at its URL in between;
 *  - what it creates is private until the editor chooses to publish it;
 *  - it never brings back what was archived here, or overwrites what came
 *    from elsewhere, unless told to.
 */

export type Action =
  | 'create'
  | 'update'
  | 'replace'
  | 'restore'
  | 'unchanged'
  | 'archive'
  | 'keep';

export type PlanItem = {
  kind: 'list' | 'query' | 'fragment' | 'chart' | 'dashboard';
  name: string;
  title: string;
  action: Action;
  /** For a replacement: where the item it would replace came from. */
  from?: string | null;
  /** For an item the bundle dropped but that is kept: what still uses it. */
  reason?: string;
  /** A query's or SQL chart's SQL: what it is now here, and what it becomes. */
  sql?: { before: string | null; after: string };
  /** A query's refresh interval, in seconds, once imported. */
  refreshSeconds?: number | null;
  /** A chart that runs hand-written SQL of its own over its result. */
  runsSql?: boolean;
  /** For an update: the fields that differ, besides the SQL. */
  changes?: Change[];
  /**
   * An update that would overwrite what an editor here changed after the
   * bundle installed it. `keep` in the import leaves such an item as it is.
   */
  localEdit?: boolean;
  /**
   * With `localEdit`: the bundle still has the item as it was installed, so
   * the edit is the only difference and there is nothing new to take.
   */
  onlyHere?: boolean;
};

export type Plan = {
  name: string;
  title: string;
  description: string;
  items: PlanItem[];
  /** Items that replace something from elsewhere or bring back something archived. */
  conflicts: number;
  /** What the import must quote, to install exactly this. */
  digest: string;
  /**
   * Set when this bundle name is installed here from another source than the
   * one it comes from now: a different file could be rewriting its items.
   * Counted in `conflicts`.
   */
  sourceChanged?: { before: string; after: string };
  /**
   * Set when this Cairn has dashboards of the bundle that the file lacks. They
   * are kept, as `items` says; these are the `archive` and `keep` items to read
   * instead when the import is told to archive them.
   */
  otherDashboards?: { count: number; items: PlanItem[] };
};

/** Where a request's bundle comes from: its URL, or `inline` when sent as is. */
export const INLINE_SOURCE = 'inline';

/** Identifies a parsed bundle's content, for the import to match the preview. */
export function bundleDigest(bundle: Bundle): string {
  return createHash('sha256').update(JSON.stringify(bundle)).digest('hex');
}

export type InstallReport = {
  bundle: string;
  dashboard: string;
  created: string[];
  updated: string[];
  unchanged: string[];
  /** What an earlier version created and this one dropped. */
  archived: string[];
};

/** Everything a bundle file contains, as retirement must leave it. */
function keptBy(bundle: Bundle): Kept {
  return {
    queries: bundle.queries.map((query) => query.slug),
    charts: bundle.charts.map((chart) => chartKey(bundle, chart.key)),
    dashboards: bundle.dashboards.map((dashboard) => dashboard.slug),
  };
}

/**
 * What importing does to an item that may already be here: nothing when it
 * already is what the bundle says, otherwise an update, a replacement or a
 * restore. An update that finds the item no longer as the bundle left it (or,
 * for an item installed before that was recorded, merely different) would
 * overwrite a local edit.
 */
function classify(
  existing:
    | { bundle: string | null; archived: boolean; installed: string | null }
    | undefined,
  bundle: Bundle,
  stored: State | null,
  incoming: State,
  skip: string[],
): Pick<
  PlanItem,
  'action' | 'from' | 'changes' | 'localEdit' | 'onlyHere'
> {
  if (!existing) return { action: 'create' };
  const other = existing.bundle !== bundle.name;
  const same = stored !== null && sameState(stored, incoming);
  const action: Action = other
    ? 'replace'
    : existing.archived
      ? 'restore'
      : same
        ? 'unchanged'
        : 'update';
  const changes = same ? [] : changesBetween(stored, incoming, skip);
  return {
    action,
    ...(other ? { from: existing.bundle } : {}),
    ...(changes.length ? { changes } : {}),
    ...(action === 'update' &&
    stored &&
    (existing.installed === null || hashState(stored) !== existing.installed)
      ? {
          localEdit: true,
          ...(hashState(incoming) === existing.installed
            ? { onlyHere: true }
            : {}),
        }
      : {}),
  };
}

/** What is retired, and what is kept instead, as items of a plan. */
function retirementItems({ archive, keep }: Retirement): PlanItem[] {
  return [
    ...archive.map(({ kind, name, title }): PlanItem => ({
      kind,
      name,
      title,
      action: 'archive',
    })),
    ...keep.map(({ kind, name, title, reason }): PlanItem => ({
      kind,
      name,
      title,
      action: 'keep',
      ...(reason ? { reason } : {}),
    })),
  ];
}

/** What importing the bundle would do, item by item; changes nothing. */
export async function planInstall(
  bundle: Bundle,
  source: string = INLINE_SOURCE,
): Promise<Plan> {
  const db = await appDb();
  const recorded = (
    await db.query<{ source: string }>(
      'SELECT source FROM bundle_sources WHERE name = $1',
      [bundle.name],
    )
  ).rows[0]?.source;
  const sourceChanged =
    recorded !== undefined && recorded !== source
      ? { before: recorded, after: source }
      : undefined;
  const items: PlanItem[] = [];
  for (const list of bundle.lists) {
    const { rows } = await db.query<{ type: string }>(
      'SELECT type FROM lists WHERE name = $1',
      [list.name],
    );
    if (rows[0] && rows[0].type !== list.type) {
      throw badRequest(
        `The bundle needs a list "${list.name}" of ${list.type}; this Cairn has one of ${rows[0].type}`,
      );
    }
    // An existing list is used as it is, values and all.
    if (!rows[0])
      items.push({
        kind: 'list',
        name: list.name,
        title: list.description || list.name,
        action: 'create',
      });
  }
  for (const query of bundle.queries) {
    const { rows } = await db.query<{
      bundle: string | null;
      archived: boolean;
      sql: string | null;
      installed: string | null;
    }>(
      `SELECT q.bundle, q.archived_at IS NOT NULL AS archived, v.sql,
              q.installed_hash AS installed
       FROM queries q LEFT JOIN query_versions v ON v.id = q.current_version_id
       WHERE q.slug = $1`,
      [query.slug],
    );
    const existing = rows[0];
    const incoming = queryState(query);
    const stored = existing ? await storedQueryState(query.slug) : null;
    const { action, ...extra } = classify(
      existing,
      bundle,
      stored,
      incoming,
      ['sql'],
    );
    items.push({
      kind: query.kind,
      name: query.slug,
      title: query.title,
      action,
      ...extra,
      sql: { before: existing?.sql ?? null, after: query.sql },
      refreshSeconds: query.refreshSeconds ?? null,
    });
  }
  for (const chart of bundle.charts) {
    const { rows } = await db.query<{
      id: string;
      bundle: string | null;
      config: { sql?: string } | null;
      installed: string | null;
    }>(
      `SELECT id, bundle, config, installed_hash AS installed FROM visualizations
       WHERE seed_key = $1 AND archived_at IS NULL`,
      [chartKey(bundle, chart.key)],
    );
    const sql = (chart.config as { sql?: unknown }).sql;
    const incoming = chartState(chart);
    const stored = rows[0] ? await storedChartState(rows[0].id) : null;
    // A chart found by its key is this bundle's only when it was stored as
    // such: a key is just text, so a file can name another bundle's chart.
    const { action, ...extra } = classify(
      rows[0]
        ? { bundle: rows[0].bundle, archived: false, installed: rows[0].installed }
        : undefined,
      bundle,
      stored,
      incoming,
      [],
    );
    items.push({
      kind: 'chart',
      name: chart.key,
      title: chart.title,
      action,
      ...extra,
      ...(typeof sql === 'string' && sql
        ? {
            runsSql: true,
            sql: { before: rows[0]?.config?.sql ?? null, after: sql },
          }
        : {}),
    });
  }
  for (const dashboard of bundle.dashboards) {
    const { rows } = await db.query<{
      bundle: string | null;
      archived: boolean;
      installed: string | null;
    }>(
      `SELECT bundle, archived_at IS NOT NULL AS archived,
              installed_hash AS installed
       FROM dashboards WHERE slug = $1`,
      [dashboard.slug],
    );
    const existing = rows[0];
    const stored = existing ? await storedDashboardState(dashboard.slug) : null;
    const { action, ...extra } = classify(
      existing,
      bundle,
      stored,
      dashboardState(bundle, dashboard),
      [],
    );
    items.push({
      kind: 'dashboard',
      name: dashboard.slug,
      title: dashboard.title,
      action,
      ...extra,
    });
  }
  // What an earlier file of this bundle created and this one dropped.
  const kept = keptBy(bundle);
  items.push(
    ...retirementItems(
      await planRetirement(bundle.name, { ...kept, otherDashboards: true }),
    ),
  );
  const count = items.filter(
    (item) => item.kind === 'dashboard' && item.action === 'keep',
  ).length;
  const otherDashboards = count
    ? {
        count,
        items: retirementItems(await planRetirement(bundle.name, kept)),
      }
    : undefined;
  return {
    name: bundle.name,
    title: bundle.title,
    description: bundle.description,
    items,
    conflicts:
      items.filter(
        (item) => item.action === 'replace' || item.action === 'restore',
      ).length + (sourceChanged ? 1 : 0),
    digest: bundleDigest(bundle),
    ...(sourceChanged ? { sourceChanged } : {}),
    ...(otherDashboards ? { otherDashboards } : {}),
  };
}

export type InstallOptions = {
  /** Overwrite items from elsewhere and bring back archived ones. */
  replace?: boolean;
  /**
   * Make the queries it creates public, and keep its dashboards' visibility.
   * Fragments stay private: they are only ever inlined, never run or shown.
   */
  publish?: boolean;
  /** The previewed plan's digest: the bundle must match it. */
  digest: string;
  /** Where the bundle comes from (see `planInstall`). */
  source?: string;
  /**
   * Items (`kind:name`, as the plan lists them) to leave as they are here:
   * only those the plan flags as local edits.
   */
  keep?: string[];
  /** Archive the bundle's dashboards here that the file does not have. */
  archiveDashboards?: boolean;
};

/**
 * Imports a bundle in one transaction: everything it writes, images and the
 * audit entry included, commits together or not at all.
 */
export function installBundle(
  bundle: Bundle,
  principal: Principal,
  options: InstallOptions,
): Promise<InstallReport> {
  return withAppTransaction(() => install(bundle, principal, options));
}

async function install(
  bundle: Bundle,
  principal: Principal,
  options: InstallOptions,
): Promise<InstallReport> {
  const plan = await planInstall(bundle, options.source);
  if (!options.digest || options.digest !== plan.digest) {
    throw new HttpError(
      409,
      'This is not the bundle that was previewed. Preview it again before importing.',
    );
  }
  if (plan.conflicts && !options.replace) {
    const names = plan.items
      .filter((item) => item.action === 'replace' || item.action === 'restore')
      .map(
        (item) =>
          `${item.kind} "${item.name}"${item.action === 'restore' ? ' (archived)' : ''}`,
      );
    if (plan.sourceChanged)
      names.push(
        `the bundle "${bundle.name}" from ${plan.sourceChanged.before}, not ${plan.sourceChanged.after}`,
      );
    throw badRequest(
      `This Cairn already has ${names.join(', ')}, not from this bundle or archived. Import with "replace" to overwrite or restore them.`,
      { conflicts: names },
    );
  }
  const publish = options.publish === true;
  const keeping = new Set(options.keep ?? []);
  for (const key of keeping) {
    if (
      !plan.items.some(
        (item) => item.localEdit && `${item.kind}:${item.name}` === key,
      )
    )
      throw badRequest(
        `"${key}" is not a local edit this import would overwrite, so there is nothing to keep`,
      );
  }

  const report: InstallReport = {
    bundle: bundle.name,
    dashboard: bundle.dashboards[0].slug,
    created: [],
    updated: [],
    unchanged: [],
    archived: [],
  };
  const db = await appDb();
  const note = `Imported with the bundle ${bundle.title}`;
  // A kept edit was weighed against this version of the item: it is asked
  // about again when the bundle changes the item once more, not before.
  const seen = (
    table: 'queries' | 'visualizations' | 'dashboards',
    column: 'slug' | 'id',
    key: string,
    state: State,
  ) =>
    db.query(`UPDATE ${table} SET installed_hash = $2 WHERE ${column} = $1`, [
      key,
      hashState(state),
    ]);

  // Lists first: queries that read them do not compile without them. They
  // are created empty; their values are for this Cairn's editors to keep.
  for (const list of bundle.lists) {
    const { rowCount } = await db.query(
      `INSERT INTO lists (name, type, description, created_by)
       VALUES ($1, $2, $3, $4) ON CONFLICT (name) DO NOTHING`,
      [list.name, list.type, list.description, principal.userId],
    );
    if (rowCount) report.created.push(`list ${list.name}`);
  }

  // Fragments come first in the list, so every query finds what it inlines.
  for (const query of bundle.queries) {
    const label = `${query.kind} ${query.slug}`;
    if (keeping.has(`${query.kind}:${query.slug}`)) {
      await seen('queries', 'slug', query.slug, queryState(query));
      report.unchanged.push(`${label} (kept)`);
      continue;
    }
    const metadata = {
      title: query.title,
      description: query.description,
      combine: query.combine ?? 'concat',
      timeoutSeconds: query.timeoutSeconds ?? null,
      refreshSeconds: query.refreshSeconds ?? null,
      rowLimit: query.rowLimit ?? null,
      networks: query.networks ?? null,
    };
    const existing = await getQuery(query.slug);
    if (!existing) {
      await createQuery(
        {
          slug: query.slug,
          kind: query.kind,
          // Someone else's SQL stays private until an editor publishes it.
          visibility: publish && query.kind === 'query' ? 'public' : 'private',
          ...metadata,
          sql: query.sql,
          parameters: query.parameters,
          note,
        },
        principal,
      );
      report.created.push(label);
    } else {
      if (existing.archivedAt) {
        await db.query(
          'UPDATE queries SET archived_at = NULL WHERE slug = $1',
          [query.slug],
        );
      }
      const before = existing.current?.id;
      const saved = await saveVersion(
        query.slug,
        { sql: query.sql, parameters: query.parameters, note },
        principal,
      );
      await updateQuery(query.slug, metadata, principal);
      (saved.current?.id === before && !existing.archivedAt
        ? report.unchanged
        : report.updated
      ).push(label);
    }
    await db.query(
      'UPDATE queries SET bundle = $2, installed_hash = $3 WHERE slug = $1',
      [
        query.slug,
        bundle.name,
        hashState((await storedQueryState(query.slug)) ?? {}),
      ],
    );
  }

  const ids = new Map<string, string>();
  for (const chart of bundle.charts) {
    const key = chartKey(bundle, chart.key);
    const { rows } = await db.query<{
      id: string;
      config: unknown;
      title: string;
      type: string;
      query: string;
    }>(
      `SELECT v.id, v.config, v.title, v.type, q.slug AS query
       FROM visualizations v JOIN queries q ON q.id = v.query_id
       WHERE v.seed_key = $1 AND v.archived_at IS NULL`,
      [key],
    );
    const label = `chart ${chart.title}`;
    if (rows[0] && keeping.has(`chart:${chart.key}`)) {
      ids.set(chart.key, rows[0].id);
      await seen('visualizations', 'id', rows[0].id, chartState(chart));
      report.unchanged.push(`${label} (kept)`);
      continue;
    }
    const input = {
      title: chart.title,
      description: chart.description,
      type: chart.type,
      config: chart.config,
    };
    if (!rows[0]) {
      const created = await createVisualization(chart.query, input, principal);
      await db.query(
        'UPDATE visualizations SET seed_key = $2, bundle = $3, installed_hash = $4 WHERE id = $1',
        [
          created.id,
          key,
          bundle.name,
          hashState((await storedChartState(created.id)) ?? {}),
        ],
      );
      ids.set(chart.key, created.id);
      report.created.push(label);
      continue;
    }
    ids.set(chart.key, rows[0].id);
    const updated = await updateVisualization(rows[0].id, input);
    if (rows[0].query !== chart.query) {
      const target = await getQuery(chart.query);
      if (!target || target.kind !== 'query' || target.archivedAt)
        throw badRequest(`No query "${chart.query}" to visualize`);
      await db.query(
        'UPDATE visualizations SET query_id = $2, updated_at = now() WHERE id = $1',
        [rows[0].id, target.id],
      );
    }
    await db.query(
      'UPDATE visualizations SET bundle = $3, installed_hash = $2 WHERE id = $1',
      [rows[0].id, hashState((await storedChartState(rows[0].id)) ?? {}), bundle.name],
    );
    const same =
      rows[0].query === chart.query &&
      rows[0].title === updated.title &&
      rows[0].type === updated.type &&
      JSON.stringify(rows[0].config) === JSON.stringify(updated.config);
    (same ? report.unchanged : report.updated).push(label);
  }

  for (const dashboard of bundle.dashboards) {
    const label = `dashboard ${dashboard.slug}`;
    if (keeping.has(`dashboard:${dashboard.slug}`)) {
      await seen(
        'dashboards',
        'slug',
        dashboard.slug,
        dashboardState(bundle, dashboard),
      );
      report.unchanged.push(`${label} (kept)`);
      continue;
    }
    const input = {
      slug: dashboard.slug,
      title: dashboard.title,
      description: dashboard.description,
      variables: dashboard.variables,
      firstTab: dashboard.firstTab ?? null,
      refreshSeconds: dashboard.refreshSeconds ?? null,
    };
    const existing = await getDashboard(dashboard.slug);
    if (existing) {
      if (existing.archivedAt) {
        await db.query(
          'UPDATE dashboards SET archived_at = NULL WHERE slug = $1',
          [dashboard.slug],
        );
      }
      // An update keeps the visibility an editor here chose.
      await updateDashboard(dashboard.slug, input, principal);
    } else {
      await createDashboard(
        {
          ...input,
          visibility: publish ? dashboard.visibility : 'private',
        },
        principal,
      );
    }
    const pictures = new Map<unknown, string>();
    for (const widget of dashboard.widgets) {
      if (widget.kind !== 'image') continue;
      const stored = await storeImage(
        new Uint8Array(Buffer.from(widget.image.data, 'base64')),
        widget.image.contentType,
        principal,
      );
      pictures.set(widget, stored.id);
    }
    await replaceWidgets(
      dashboard.slug,
      dashboard.widgets.map((widget) =>
        widget.kind === 'image'
          ? {
              kind: 'image',
              text: pictures.get(widget),
              width: widget.width,
              height: widget.height,
              options: widget.options,
            }
          : widget.kind === 'text'
          ? {
              kind: 'text',
              text: widget.text,
              width: widget.width,
              height: widget.height,
              options: widget.options,
            }
          : {
              kind: 'visualization',
              visualization: ids.get(widget.chart),
              width: widget.width,
              height: widget.height,
              options: widget.options,
            },
      ),
    );
    await db.query(
      'UPDATE dashboards SET bundle = $2, installed_hash = $3 WHERE slug = $1',
      [
        dashboard.slug,
        bundle.name,
        hashState((await storedDashboardState(dashboard.slug)) ?? {}),
      ],
    );
    (existing ? report.updated : report.created).push(label);
  }

  await db.query(
    `INSERT INTO bundle_sources (name, source, digest, title, description)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (name) DO UPDATE
       SET source = $2, digest = $3, title = $4, description = $5,
           updated_at = now()`,
    [
      bundle.name,
      options.source ?? INLINE_SOURCE,
      plan.digest,
      bundle.title,
      bundle.description,
    ],
  );

  // The last transaction of the import: what it retires and its audit entry
  // commit together. Importing is someone else's SQL arriving: the log keeps
  // who did it and how much, never the SQL.
  const retired = await retire(
    bundle.name,
    { ...keptBy(bundle), otherDashboards: !options.archiveDashboards },
    async (client, done) => {
      await recordAudit(client, actorFor(principal), 'bundle.install', bundle.name, {
        created: report.created.length,
        updated: report.updated.length,
        archived: done.archive.length,
        publish,
        replace: options.replace === true,
      });
    },
  );
  report.archived = retired.archive.map(
    (item) => `${item.kind} ${item.kind === 'chart' ? item.title : item.name}`,
  );
  return report;
}

/** Removes a bundle: archives what `retire` archives, and records who did. */
export async function removeBundle(
  name: string,
  principal: Principal,
): Promise<Retirement> {
  const done = await retire(name, {}, async (client, plan) => {
    await client.query('DELETE FROM bundle_sources WHERE name = $1', [name]);
    if (!plan.archive.length && !plan.keep.length) return;
    await recordAudit(client, actorFor(principal), 'bundle.remove', name, {
      archived: plan.archive.length,
      kept: plan.keep.length,
    });
  });
  return done;
}

/**
 * Bundles this Cairn has imported, with their dashboards: any bundle with
 * something left that is not archived, so one whose dashboards were archived
 * by hand can still be removed.
 */
export async function installedBundles(): Promise<
  Array<{
    name: string;
    dashboards: Array<{ slug: string; title: string }>;
    queries: number;
    charts: number;
  }>
> {
  const db = await appDb();
  const { rows } = await db.query<{
    name: string;
    dashboards: Array<{ slug: string; title: string }>;
    queries: number;
    charts: number;
  }>(
    `WITH named AS (
       SELECT bundle FROM queries WHERE bundle IS NOT NULL AND archived_at IS NULL
       UNION SELECT bundle FROM visualizations WHERE bundle IS NOT NULL AND archived_at IS NULL
       UNION SELECT bundle FROM dashboards WHERE bundle IS NOT NULL AND archived_at IS NULL
     )
     SELECT n.bundle AS name,
            COALESCE((SELECT json_agg(json_build_object('slug', d.slug, 'title', d.title) ORDER BY d.created_at)
                      FROM dashboards d WHERE d.bundle = n.bundle AND d.archived_at IS NULL), '[]') AS dashboards,
            (SELECT count(*)::int FROM queries q WHERE q.bundle = n.bundle AND q.archived_at IS NULL) AS queries,
            (SELECT count(*)::int FROM visualizations v WHERE v.bundle = n.bundle AND v.archived_at IS NULL) AS charts
     FROM named n ORDER BY n.bundle`,
  );
  return rows;
}
