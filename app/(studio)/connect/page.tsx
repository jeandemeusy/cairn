import type { Metadata } from 'next';
import { connection } from 'next/server';

import { enabled } from '@/lib/mcp/enabled';

import { Connect } from './connect';

export const metadata: Metadata = {
  title: 'MCP and API',
  robots: { index: false, follow: false },
};

export default async function ConnectPage() {
  // The switch is read when the page is asked for, not when it is built.
  await connection();
  return <Connect mcp={enabled()} />;
}
