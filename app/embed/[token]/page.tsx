import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import { HttpError } from '@/lib/api/errors';
import { limitReader } from '@/lib/api/rate-limit';

import { embedView } from '@/lib/embed/view';

import type { WidgetPayload } from '../../viz/widget-tile';
import { EmbedTile } from './embed-tile';

export const dynamic = 'force-dynamic';

/** Not for search engines, and not for the sites it is shown on to learn the link from. */
export const metadata: Metadata = {
  title: 'Cairn',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

type Props = { params: Promise<{ token: string }> };

/**
 * One chart of a dashboard, drawn for a frame on another site.
 *
 * The token in the address is the only credential, and it is never sent
 * anywhere else: the data is read here, on the server, and handed to the tile
 * as it renders. There is no API route a token could be used on, no cookie to
 * read and no session, so signing in changes nothing about this page.
 *
 * The address carries no filters: the chart is always the one the editor
 * embedded, with the filters fixed when the link was made (else the
 * dashboard's defaults), so a link cannot be turned into a way to read the
 * chart for other values, or to make the server compute values it has never
 * seen. Callers are counted per address like any
 * signed-out reader.
 */
export default async function EmbedPage({ params }: Props) {
  const { token } = await params;
  try {
    limitReader(new Request('http://embed.invalid', { headers: await headers() }));
  } catch (error) {
    if (error instanceof HttpError && error.status === 429) {
      return <p className="embed-note">Too many requests. Try again in a minute.</p>;
    }
    throw error;
  }
  const view = await embedView(token, {});
  if (!view) notFound();
  return (
    <EmbedTile
      id={view.widget}
      title={view.title}
      note={view.note}
      spec={view.spec as Parameters<typeof EmbedTile>[0]['spec']}
      payload={view.payload as WidgetPayload}
    />
  );
}
