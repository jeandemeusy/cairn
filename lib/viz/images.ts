import 'server-only';

import { seesEverything, seesPrivate, type Audience } from '../auth/audience';
import { notFound } from '../api/errors';
import type { Principal } from '../auth/session';
import { appDb } from '../db/app';
import { checkImage, isImageId, type ImageType } from './image-bytes';

/**
 * Images for dashboard image tiles: stored as bytes, served from the app's own
 * origin, and readable by whoever may read a dashboard that shows them.
 */

export async function storeImage(
  bytes: Uint8Array,
  declared: string | undefined,
  principal: Principal | null,
): Promise<{ id: string; contentType: ImageType; size: number }> {
  const contentType = checkImage(bytes, declared);
  const db = await appDb();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO images (content_type, data, created_by)
     VALUES ($1, $2, $3) RETURNING id`,
    [contentType, Buffer.from(bytes), principal?.userId ?? null],
  );
  return { id: rows[0].id, contentType, size: bytes.length };
}

export type StoredImage = {
  contentType: ImageType;
  data: Buffer;
  /** Shown on a public or unlisted dashboard, so anyone may read it. */
  public: boolean;
};

/**
 * The image, when this reader may see it: anyone for an image shown on a public
 * or unlisted dashboard; only an editor for one on a private dashboard or on
 * none yet (just uploaded, not saved into a dashboard).
 */
export async function readImage(
  id: string,
  audience: Audience,
): Promise<StoredImage> {
  if (!isImageId(id)) throw notFound('No such image');
  const db = await appDb();
  const { rows } = await db.query<{
    content_type: ImageType;
    data: Buffer;
    shown: boolean;
    open: boolean;
  }>(
    `SELECT i.content_type, i.data,
            EXISTS (
              SELECT 1 FROM dashboard_widgets w
              JOIN dashboards d ON d.id = w.dashboard_id
              WHERE w.kind = 'image' AND w.text = i.id::text
                AND d.archived_at IS NULL AND ($2 OR d.visibility <> 'private')
            ) AS shown,
            EXISTS (
              SELECT 1 FROM dashboard_widgets w
              JOIN dashboards d ON d.id = w.dashboard_id
              WHERE w.kind = 'image' AND w.text = i.id::text
                AND d.archived_at IS NULL AND d.visibility <> 'private'
            ) AS open
     FROM images i WHERE i.id = $1`,
    [id, seesPrivate(audience)],
  );
  const row = rows[0];
  if (!row || (!row.shown && !seesEverything(audience)))
    throw notFound('No such image');
  return { contentType: row.content_type, data: row.data, public: row.open };
}

/** Whether an image exists, for a widget that names one. */
export async function imagesExist(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const db = await appDb();
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM images WHERE id = ANY ($1)',
    [ids],
  );
  return new Set(rows.map((row) => row.id));
}

/** Drops uploads no dashboard shows, a day after they were made. */
export async function pruneImages(): Promise<void> {
  const db = await appDb();
  await db.query(
    `DELETE FROM images i
     WHERE i.created_at < now() - interval '1 day'
       AND NOT EXISTS (
         SELECT 1 FROM dashboard_widgets w
         WHERE w.kind = 'image' AND w.text = i.id::text
       )`,
  );
}
