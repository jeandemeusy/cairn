import 'server-only';

import packageJson from '../package.json' with { type: 'json' };

/**
 * What is running: the release from package.json and the commit the image was
 * built from, which the container records in CAIRN_COMMIT. Anything but a full
 * commit hash, a local run included, is no commit.
 */

export type AppVersion = { version: string; commit: string | null };

export function appVersion(): AppVersion {
  const commit = process.env.CAIRN_COMMIT ?? '';
  return {
    version: packageJson.version,
    commit: /^[0-9a-f]{40}$/.test(commit) ? commit : null,
  };
}
