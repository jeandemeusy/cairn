import 'server-only';

import { HttpError } from '../api/errors';
import { dashboardData } from '../viz/dashboard-data';
import { requireDashboard } from '../viz/store';
import { resolveEmbedToken } from './tokens';

/**
 * What an embed link shows: the one chart its token opens, with its data.
 *
 * It is read here, on the server, for a signed-in viewer's view of that chart
 * (a private chart shows, a failure stays vague), and only what the tile needs
 * leaves: the chart's type and how it is drawn, never its steps or SQL, and not
 * a word of the rest of the dashboard.
 */

type Payload =
  | {
      state: 'ok';
      data: Extract<
        Awaited<ReturnType<typeof dashboardData>>['widgets'][number],
        { state: 'ok' }
      >['data'];
    }
  | { state: 'error'; error: { status: number; message: string } }
  | { state: 'private' };

export type EmbedView = {
  widget: string;
  title: string;
  note?: string;
  spec: { type: string; encoding: unknown; options: unknown };
  payload: Payload;
};

/** `null` for every way a link can be wrong, so none can be told from another. */
export async function embedView(
  token: string,
  filters: Record<string, string | undefined>,
): Promise<EmbedView | null> {
  const resolved = await resolveEmbedToken(token);
  if (!resolved) return null;
  let dashboard;
  try {
    dashboard = await requireDashboard(resolved.dashboard, 'member');
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
  const widget = dashboard.widgets.find(
    (entry) => entry.visualization?.id === resolved.visualization,
  );
  const chart = widget?.visualization;
  if (!widget || !chart) return null;

  let widgets;
  try {
    // The link's own filters win: an address never changes what a link shows.
    ({ widgets } = await dashboardData(
      dashboard,
      { ...filters, ...resolved.filters },
      'member',
      {
        visualization: chart.id,
      },
    ));
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
  const entry = widgets[0];
  const payload: Payload =
    entry?.state === 'ok'
      ? { state: 'ok', data: entry.data }
      : entry?.state === 'error'
        ? { state: 'error', error: entry.error }
        : entry?.state === 'private'
          ? { state: 'private' }
          : {
              state: 'error',
              error: {
                status: 404,
                message: 'This chart needs a filter that is not set.',
              },
            };
  return {
    widget: widget.id,
    title: widget.options.title ?? chart.title,
    note: widget.options.note,
    spec: {
      type: chart.type,
      encoding: chart.config.encoding,
      options: chart.config.options,
    },
    payload,
  };
}
