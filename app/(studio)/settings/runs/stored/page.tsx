import type { Metadata } from 'next';

import { StoredData } from '../stored-data';

export const metadata: Metadata = {
  title: 'Stored data',
  robots: { index: false, follow: false },
};

/** Every stored query and fragment by data source, with a rebuild for each. */
export default function StoredDataPage() {
  return <StoredData />;
}
