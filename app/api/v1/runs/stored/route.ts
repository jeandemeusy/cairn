import { noStore, requireEditor, route } from '@/lib/api/handler';
import { listStored } from '@/lib/query/rebuild';

export const dynamic = 'force-dynamic';

/**
 * What is stored for every scheduled query and fragment: when it was built,
 * its row count, and whether the last refresh was full or incremental.
 */
export const GET = route(async (request: Request) => {
  await requireEditor(request);
  return noStore(request, { stored: await listStored() });
});
