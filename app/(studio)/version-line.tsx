'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

import type { AppVersion } from '@/lib/version';

import { api } from './api';
import { isOutdated, versionLabel } from './version-compare';

/** How often a visible tab asks, and the least time between two questions. */
const CHECK_EVERY_MS = 5 * 60_000;
const CHECK_GAP_MS = 4 * 60_000;

function VersionLink({ of }: { of: AppVersion }) {
  return of.commit ? (
    <a
      href={`https://github.com/jeandemeusy/cairn/commit/${of.commit}`}
      target="_blank"
      rel="noopener"
    >
      {versionLabel(of)}
    </a>
  ) : (
    <span>{versionLabel(of)}</span>
  );
}

/**
 * The running version, for whoever is signed in, and an offer to reload once
 * the server runs another one than this page.
 *
 * `initial` is what the server put in the document. It is kept for the life of
 * the tab: a later render by the server describes the server, not the scripts
 * already running here. A page loaded signed out has none, so it takes the
 * first answer it gets after signing in.
 */
export function VersionLine({
  initial,
  signedIn,
}: {
  initial: AppVersion | null;
  signedIn: boolean;
}) {
  const [page, setPage] = useState(initial);
  const [server, setServer] = useState<AppVersion | null>(null);
  const unknown = page === null;

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    let checked = unknown ? 0 : Date.now();
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - checked < CHECK_GAP_MS) return;
      checked = Date.now();
      api<AppVersion>('/api/v1/version')
        .then((answer) => {
          if (!live) return;
          setPage((current) => current ?? answer);
          setServer(answer);
        })
        .catch(() => undefined);
    };
    if (unknown) check();
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [signedIn, unknown]);

  if (!signedIn || !page) return null;
  if (!server || !isOutdated(page, server)) {
    return (
      <div className="sidebar-version">
        <VersionLink of={page} />
      </div>
    );
  }
  const text = `This page is ${versionLabel(page)}, the server runs ${versionLabel(server)}`;
  return (
    <>
      <output className="sidebar-version">
        This page: <VersionLink of={page} />
        <br />
        Server: <VersionLink of={server} />
      </output>
      <button
        type="button"
        className="nav-link sidebar-reload"
        title={`Reload. ${text}`}
        onClick={() => window.location.reload()}
      >
        <RefreshCw size={16} aria-hidden="true" />
        <span>Reload</span>
      </button>
    </>
  );
}
