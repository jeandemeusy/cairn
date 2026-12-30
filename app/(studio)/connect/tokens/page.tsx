import type { Metadata } from 'next';

import { TokenSettings } from './token-settings';

export const metadata: Metadata = {
  title: 'API tokens',
  robots: { index: false, follow: false },
};

export default function TokensPage() {
  return <TokenSettings />;
}
