// Imports examples/bundles/gnosis-vpn.json through the app's own install code,
// for `npm run dev:demo`. Run with the test loader, which resolves `@/` and
// `server-only`; reads APP_*DATABASE_URL from the environment and prints no
// secrets. Importing again updates what the first import created.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { DEFAULT_USERNAME, type Principal } from '../lib/auth/session';
import { bundleDigest, installBundle } from '../lib/bundles/install';
import { parseBundle } from '../lib/bundles/format';
import { appDb } from '../lib/db/app';

const file = path.join(
  import.meta.dirname,
  '..',
  'examples',
  'bundles',
  'gnosis-vpn.json',
);
const bundle = parseBundle(JSON.parse(await readFile(file, 'utf8')));

// The editor account is made at first sign-in; the import needs its row now.
// It stays without a password here: the app sets it from the environment.
const db = await appDb();
await db.query(
  `INSERT INTO users (username, display_name, password_hash, role, managed_by_env)
   VALUES ($1, 'Editor', NULL, 'admin', TRUE)
   ON CONFLICT (username) DO NOTHING`,
  [DEFAULT_USERNAME],
);
const { rows } = await db.query<{ id: string }>(
  'SELECT id FROM users WHERE username = $1',
  [DEFAULT_USERNAME],
);
const principal: Principal = {
  userId: rows[0].id,
  username: DEFAULT_USERNAME,
  email: null,
  role: 'admin',
};

const report = await installBundle(bundle, principal, {
  replace: false,
  publish: false,
  digest: bundleDigest(bundle),
});
console.log(
  `Bundle ${report.bundle}: ${report.created.length} created, ${report.updated.length} updated, ${report.unchanged.length} unchanged.`,
);
await db.end();
