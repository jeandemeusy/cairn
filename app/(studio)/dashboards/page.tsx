import { DashboardList } from './dashboard-list';

/** Every dashboard; `?new` opens the form for another one. */
export default async function DashboardsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <DashboardList adding={'new' in (await searchParams)} />;
}
