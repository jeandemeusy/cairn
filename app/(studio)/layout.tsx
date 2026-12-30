import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { optionalMember } from '@/lib/api/handler';
import { appVersion } from '@/lib/version';

import { NavProvider } from './nav';
import { SearchPalette } from './search';
import { SessionProvider } from './session';
import { Sidebar, StudioBanner } from './sidebar';
import './studio.css';

export const metadata: Metadata = {
  title: { template: '%s · Cairn', default: 'Cairn' },
};

/**
 * Every page: the dashboards, the queries behind
 * them and the settings, with the sidebar beside them. Readable by anyone for
 * what is public; editing needs the password.
 */
export default async function StudioLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The version goes into the page for a signed-in visitor only. Any failure
  // to tell who is asking counts as signed out.
  const member = await optionalMember(
    new Request('http://localhost', { headers: await headers() }),
  ).catch(() => null);
  return (
    <SessionProvider>
      <NavProvider>
        <div className="studio studio-shell">
          <a className="skip-link" href="#studio-content">
            Skip to content
          </a>
          <Sidebar version={member ? appVersion() : null} />
          <div className="studio-main">
            <StudioBanner />
            <div id="studio-content" className="studio-content" tabIndex={-1}>
              {children}
            </div>
          </div>
          <SearchPalette />
        </div>
      </NavProvider>
    </SessionProvider>
  );
}
