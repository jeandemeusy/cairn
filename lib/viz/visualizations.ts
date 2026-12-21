import 'server-only';

import type { PoolClient } from 'pg';

import { badRequest, notFound } from '../api/errors';
import { seesPrivate, type Audience } from '../auth/audience';
import type { Principal } from '../auth/session';
import { appDb, transaction } from '../db/app';
import {
  finalizeConfig,
  parseConfig,
  parseType,
  type VisualizationConfig,
  type VisualizationType,
} from './config';
import { UUID, description, title } from './fields';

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

export type VisualizationRow = {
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

export const SELECT_VISUALIZATION = `
  SELECT v.id, q.slug AS query, q.title AS query_title,
         q.visibility AS query_visibility,
         q.archived_at IS NOT NULL AS query_archived,
         v.title, v.description, v.type,
         v.config, u.username AS created_by, v.updated_at
  FROM visualizations v
  JOIN queries q ON q.id = v.query_id
  LEFT JOIN users u ON u.id = v.created_by
`;

export function toVisualization(row: VisualizationRow): Visualization {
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
    // An unlisted query is for those who have its link: its charts are read
    // through it, never listed, as listQueries does not list the query.
    conditions.push(
      filter.query ? `q.visibility <> 'private'` : `q.visibility = 'public'`,
    );
  }
  const { rows } = await db.query<VisualizationRow>(
    `${SELECT_VISUALIZATION} WHERE ${conditions.join(' AND ')}
     ORDER BY q.slug, v.created_at`,
    values,
  );
  return rows.map(toVisualization);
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
export async function archiveVisualization(
  id: string,
  within?: Pick<PoolClient, 'query'>,
): Promise<void> {
  if (!UUID.test(id)) throw notFound('No such visualization');
  const work = async (client: Pick<PoolClient, 'query'>) => {
    const { rowCount } = await client.query(
      `UPDATE visualizations SET archived_at = now() WHERE id = $1 AND archived_at IS NULL`,
      [id],
    );
    if (!rowCount) throw notFound('No such visualization');
    await client.query(
      'DELETE FROM dashboard_widgets WHERE visualization_id = $1',
      [id],
    );
  };
  // Inside the caller's transaction when it has one.
  if (within) await work(within);
  else await transaction(work);
}
