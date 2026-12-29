import { noStore, requireEditor, route } from '@/lib/api/handler';
import { checkBundleUpdates, recentBundleUpdates } from '@/lib/bundles/updates';

export const dynamic = 'force-dynamic';

/**
 * Whether the file each imported bundle came from has changed since. Reads
 * the files, so it takes as long as they do to download; `?recent=1` takes an
 * answer up to half an hour old. Editors only.
 */
export const GET = route(async (request: Request) => {
  await requireEditor(request);
  const recent = new URL(request.url).searchParams.get('recent') === '1';
  return noStore(request, {
    updates: await (recent ? recentBundleUpdates() : checkBundleUpdates()),
  });
});
