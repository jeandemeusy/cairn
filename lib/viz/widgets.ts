import 'server-only';

import { badRequest, notFound } from '../api/errors';
import { transaction } from '../db/app';
import type { Dashboard, WidgetOptions } from './dashboard-types';
import { getDashboard } from './dashboards';
import { SLUG, UUID, VAR_NAME } from './fields';
import { isImageId } from './image-bytes';
import { imagesExist, pruneImages } from './images';
import { asText } from './text';

export function parseWidgetOptions(
  input: unknown,
  where: string,
): WidgetOptions {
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
      options.layout.column +
        (kind === 'text' && !options.textStyle ? 12 : width) >
        12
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
    if (widgets.length) {
      // One statement for the whole layout; the position is the place in the list.
      await client.query(
        `INSERT INTO dashboard_widgets
           (dashboard_id, position, kind, visualization_id, text, width, height, options)
         SELECT $1, w.ordinality - 1, w.kind, w.visualization_id, w.text, w.width, w.height, w.options::jsonb
         FROM unnest($2::text[], $3::uuid[], $4::text[], $5::int[], $6::int[], $7::text[])
           WITH ORDINALITY AS w(kind, visualization_id, text, width, height, options, ordinality)`,
        [
          dashboard.id,
          widgets.map((widget) => widget.kind),
          widgets.map((widget) => widget.visualization),
          widgets.map((widget) => widget.text),
          widgets.map((widget) => widget.width),
          widgets.map((widget) => widget.height),
          widgets.map((widget) => JSON.stringify(widget.options)),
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
