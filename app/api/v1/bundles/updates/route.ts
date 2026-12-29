import { noStore, requireEditor, route } from '@/lib/api/handler';
import { bundleUpdates } from '@/lib/bundles/updates';

export const dynamic = 'force-dynamic';

/**
 * Whether the file each imported bundle came from has changed since. Reads
 * the files, so it takes as long as they do to download. Editors only.
 */
export const GET = route(async (request: Request) => {
  await requireEditor(request);
  return noStore(request, { updates: await bundleUpdates() });
});
