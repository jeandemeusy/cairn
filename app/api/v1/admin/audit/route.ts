import { noStore, requireAdmin, route } from '@/lib/api/handler';
import { listAudit } from '@/lib/auth/audit';

export const dynamic = 'force-dynamic';

/** The latest changes to accounts, newest first. */
export const GET = route(async (request: Request) => {
  await requireAdmin(request);
  return noStore(request, { entries: await listAudit() });
});
