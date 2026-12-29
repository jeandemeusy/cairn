import type { Metadata } from 'next';
import { Suspense } from 'react';

import { LineageView } from './lineage-view';

export const metadata: Metadata = { title: 'Lineage' };

/** `?focus=query:<slug>` (or `chart:<id>`, `table:<name>`…) opens on one item. */
export default function LineagePage() {
  return (
    <Suspense>
      <LineageView />
    </Suspense>
  );
}
