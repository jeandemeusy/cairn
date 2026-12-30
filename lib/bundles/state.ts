import 'server-only';

import { createHash } from 'node:crypto';

import { appDb } from '../db/app';
import { parseDefinitions } from '../query/params';
import { getQuery } from '../query/store';
import { finalizeConfig, parseConfig, parseType } from '../viz/config';
import {
  getDashboard,
  parseVariables,
  parseWidgetOptions,
} from '../viz/store';
import type { Bundle, BundleChart, BundleDashboard, BundleQuery } from './format';

/**
 * An item's content in one shape, whether it comes from a bundle file or from
 * what is stored here: the fields a bundle writes, normalised the way the
 * stores normalise them. Two states are equal when importing one over the
 * other would change nothing, and a state's hash is what the item was when a
 * bundle installed it (`installed_hash`), so a later difference is a local
 * edit.
 */
export type State = Record<string, unknown>;

/** A bundle's chart key as stored (`seed_key`). */
export function chartKey(bundle: Bundle, key: string): string {
  return key.includes('/') ? key : `${bundle.name}/${key}`;
}

/** Stable JSON: keys sorted, so equal content always hashes the same. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>)
            .filter(([, entry]) => entry !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : inner,
  );
}

export function sameState(a: State, b: State): boolean {
  return stable(a) === stable(b);
}

export function hashState(state: State): string {
  return createHash('sha256').update(stable(state)).digest('hex');
}

export function queryState(query: BundleQuery): State {
  return {
    kind: query.kind,
    title: query.title.trim(),
    description: query.description,
    sql: query.sql.trim(),
    parameters: parseDefinitions(query.parameters),
    refreshSeconds: query.refreshSeconds ?? null,
    combine: query.combine ?? 'concat',
    timeoutSeconds: query.timeoutSeconds ?? null,
    rowLimit: query.rowLimit ?? null,
    ...(query.networks?.length ? { networks: query.networks } : {}),
  };
}

export async function storedQueryState(slug: string): Promise<State | null> {
  const query = await getQuery(slug);
  if (!query?.current) return null;
  return {
    kind: query.kind,
    title: query.title,
    description: query.description,
    sql: query.current.sql,
    parameters: query.current.parameters,
    refreshSeconds: query.refreshSeconds,
    combine: query.combine,
    timeoutSeconds: query.timeoutSeconds,
    rowLimit: query.rowLimit,
    ...(query.networks ? { networks: query.networks } : {}),
  };
}

export function chartState(chart: BundleChart): State {
  const type = parseType(chart.type);
  return {
    query: chart.query,
    title: chart.title.trim(),
    description: chart.description,
    type,
    config: finalizeConfig(type, parseConfig(chart.config)),
  };
}

export async function storedChartState(id: string): Promise<State | null> {
  const db = await appDb();
  const { rows } = await db.query<{
    query: string;
    title: string;
    description: string;
    type: string;
    config: unknown;
  }>(
    `SELECT q.slug AS query, v.title, v.description, v.type, v.config
     FROM visualizations v JOIN queries q ON q.id = v.query_id
     WHERE v.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

const imageHash = (contentType: string, data: Uint8Array): string =>
  `${contentType}:${createHash('sha256').update(data).digest('hex')}`;

export function dashboardState(bundle: Bundle, dashboard: BundleDashboard): State {
  return {
    title: dashboard.title.trim(),
    description: dashboard.description,
    variables: parseVariables(dashboard.variables),
    // Only when set, so what was installed before these existed still matches.
    ...(dashboard.firstTab ? { firstTab: dashboard.firstTab } : {}),
    ...(dashboard.refreshSeconds
      ? { refreshSeconds: dashboard.refreshSeconds }
      : {}),
    widgets: dashboard.widgets.map((widget, at) => {
      const where = `widgets[${at}]`;
      const placed = {
        kind: widget.kind,
        width: widget.width,
        height: widget.height,
        options: parseWidgetOptions(widget.options, where),
      };
      return widget.kind === 'visualization'
        ? { ...placed, chart: chartKey(bundle, widget.chart) }
        : widget.kind === 'image'
          ? {
              ...placed,
              image: imageHash(
                widget.image.contentType,
                Buffer.from(widget.image.data, 'base64'),
              ),
            }
          : { ...placed, text: widget.text.slice(0, 5_000) };
    }),
  };
}

export async function storedDashboardState(slug: string): Promise<State | null> {
  const dashboard = await getDashboard(slug);
  if (!dashboard) return null;
  const db = await appDb();
  const { rows } = await db.query<{
    kind: 'visualization' | 'text' | 'image';
    text: string;
    width: number;
    height: number;
    options: unknown;
    seed_key: string | null;
    visualization_id: string | null;
    content_type: string | null;
    data: Buffer | null;
  }>(
    `SELECT w.kind, w.text, w.width, w.height, w.options, w.visualization_id,
            v.seed_key, i.content_type, i.data
     FROM dashboard_widgets w
     LEFT JOIN visualizations v ON v.id = w.visualization_id
     LEFT JOIN images i ON w.kind = 'image' AND i.id::text = w.text
     WHERE w.dashboard_id = $1 ORDER BY w.position`,
    [dashboard.id],
  );
  return {
    title: dashboard.title,
    description: dashboard.description,
    variables: dashboard.variables,
    ...(dashboard.firstTab ? { firstTab: dashboard.firstTab } : {}),
    ...(dashboard.refreshSeconds
      ? { refreshSeconds: dashboard.refreshSeconds }
      : {}),
    widgets: rows.map((row) => {
      const placed = {
        kind: row.kind,
        width: row.width,
        height: row.height,
        options: row.options,
      };
      return row.kind === 'visualization'
        ? { ...placed, chart: row.seed_key ?? row.visualization_id }
        : row.kind === 'image'
          ? {
              ...placed,
              image: imageHash(row.content_type ?? '', row.data ?? new Uint8Array()),
            }
          : { ...placed, text: row.text };
    }),
  };
}

export type Change = { field: string; before: string; after: string };

/** Long enough for a description or a tile, so that what differs is in it. */
const MAX_VALUE = 2_000;

const short = (value: unknown): string => {
  const text = typeof value === 'string' ? value : (stable(value) ?? 'none');
  return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE - 3)}...` : text;
};

/**
 * The fields that differ, as a short list for a person to read. Objects are
 * compared one level down (a chart's config key, a dashboard's tile), SQL is
 * left to the line diff.
 */
export function changesBetween(
  before: State | null,
  after: State,
  skip: string[] = [],
): Change[] {
  if (!before) return [];
  const changes: Change[] = [];
  const push = (field: string, a: unknown, b: unknown) => {
    if (stable(a) !== stable(b))
      changes.push({
        field,
        before: a === undefined ? 'none' : short(a),
        after: b === undefined ? 'none' : short(b),
      });
  };
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (skip.includes(field)) continue;
    const a = before[field];
    const b = after[field];
    if (field === 'config') {
      const left = (a ?? {}) as Record<string, unknown>;
      const right = (b ?? {}) as Record<string, unknown>;
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)]))
        push(`config.${key}`, left[key], right[key]);
    } else if (field === 'widgets') {
      const left = (a ?? []) as unknown[];
      const right = (b ?? []) as unknown[];
      if (left.length !== right.length)
        push('tiles', `${left.length}`, `${right.length}`);
      for (let at = 0; at < Math.min(left.length, right.length); at += 1)
        push(`tile ${at + 1}`, left[at], right[at]);
    } else push(field, a, b);
  }
  return changes;
}
