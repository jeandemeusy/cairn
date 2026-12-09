import type { Metadata } from 'next';

import { AcceptForm } from './accept-form';

export const metadata: Metadata = {
  title: 'Choose a password',
  robots: { index: false, follow: false },
  // The token is in the address: keep it from being sent on as a referrer.
  referrer: 'no-referrer',
};

export default async function AcceptPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const token = (await searchParams).token;
  return <AcceptForm token={typeof token === 'string' ? token : ''} />;
}
