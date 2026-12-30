import type { AppVersion } from '@/lib/version';

/** How a version is written: "0.1.0 · 425a1b6", or "dev" without a commit. */
export function versionLabel({ version, commit }: AppVersion): string {
  return commit ? `${version} · ${commit.slice(0, 7)}` : 'dev';
}

/** Whether the server runs something else than the page was loaded from. */
export function isOutdated(
  page: AppVersion | null,
  server: AppVersion | null,
): boolean {
  if (!page || !server) return false;
  return page.version !== server.version || page.commit !== server.commit;
}
