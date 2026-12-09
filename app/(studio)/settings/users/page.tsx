import type { Metadata } from 'next';

import { UserSettings } from './user-settings';

export const metadata: Metadata = {
  title: 'Users',
  robots: { index: false, follow: false },
};

export default function UsersPage() {
  return <UserSettings />;
}
