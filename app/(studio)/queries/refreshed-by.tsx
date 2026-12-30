import { LayoutDashboard } from 'lucide-react';
import Link from 'next/link';

import type { ChartHost } from '../api';
import { every } from '../time';

/** Says that a dashboard refreshes a query more often than its own schedule. */
export function RefreshedBy({ dashboard }: { dashboard: ChartHost }) {
  const often = every(dashboard.refreshSeconds);
  return (
    <Link
      className="chip"
      href={`/dashboards/${dashboard.slug}`}
      title={`${dashboard.title} refreshes everything it shows ${often}`}
    >
      <LayoutDashboard size={13} aria-hidden="true" />
      {dashboard.title}: {often}
    </Link>
  );
}
