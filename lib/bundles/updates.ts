import 'server-only';

import { appDb } from '../db/app';
import { fetchBundle } from './fetch';
import { parseBundle } from './format';
import { bundleDigest, INLINE_SOURCE, planInstall } from './install';

export type BundleUpdate = {
  name: string;
  /** The URL the bundle was imported from; null when it was sent as a file. */
  source: string | null;
  /** `unknown`: there is no URL to look at, or it could not be read. */
  state: 'current' | 'available' | 'unknown';
  /** Why the file at the source could not be compared. */
  error?: string;
};

/**
 * Whether the file each bundle was imported from has changed since. Downloads
 * them, under the limits of any import (fetch.ts), and changes nothing here.
 *
 * What was edited here is not an update: the file is compared with the one
 * that was imported, not with what became of it. Only when that says they
 * differ, or was not recorded, is it asked what importing would change, so a
 * file that would change nothing is not announced.
 */
export async function bundleUpdates(
  download: (url: string) => Promise<unknown> = fetchBundle,
): Promise<BundleUpdate[]> {
  const db = await appDb();
  const { rows } = await db.query<{
    name: string;
    source: string;
    digest: string | null;
  }>('SELECT name, source, digest FROM bundle_sources ORDER BY name');
  return Promise.all(
    rows.map(async ({ name, source, digest }): Promise<BundleUpdate> => {
      if (source === INLINE_SOURCE)
        return { name, source: null, state: 'unknown' };
      try {
        const bundle = parseBundle(await download(source));
        if (bundle.name !== name)
          return {
            name,
            source,
            state: 'unknown',
            error: `The file there is now the bundle "${bundle.name}"`,
          };
        if (bundleDigest(bundle) === digest)
          return { name, source, state: 'current' };
        const { items } = await planInstall(bundle, source);
        const changes = items.some(
          (item) => item.action !== 'unchanged' && item.action !== 'keep',
        );
        return { name, source, state: changes ? 'available' : 'current' };
      } catch (error) {
        return {
          name,
          source,
          state: 'unknown',
          error: (error as Error).message,
        };
      }
    }),
  );
}
