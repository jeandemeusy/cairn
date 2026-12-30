import { badRequest } from '@/lib/api/errors';
import {
  BUNDLE_BODY_MAX_BYTES,
  noStore,
  readBody,
  requireEditor,
  route,
} from '@/lib/api/handler';
import { installBundle, installedBundles } from '@/lib/bundles/install';
import { bundleFrom, sourceOf } from '@/lib/bundles/request';
import { nudgeScheduler } from '@/lib/query/scheduler';

export const dynamic = 'force-dynamic';

/** The bundles this Cairn has imported. Editors only. */
export const GET = route(async (request: Request) => {
  await requireEditor(request);
  return noStore(request, { bundles: await installedBundles() });
});

/**
 * Imports a bundle, or brings one imported before up to date:
 *
 *   { "bundle": {…} | "url": "https://…", "digest": "…",
 *     "publish": false, "replace": false, "keep": ["query:slug", …],
 *     "archiveDashboards": false }
 *
 * `digest` is the one /preview answered with, so what is installed is what
 * was reviewed. What the import creates is private unless `publish`;
 * `replace` overwrites same-named items from elsewhere and brings back
 * archived ones. `keep` lists the items (`kind:name`, as /preview names
 * them) flagged `localEdit` that stay as they are here instead of taking the
 * bundle's version. Dashboards of the bundle that the file does not have stay
 * unless `archiveDashboards`. Its queries are then run by the scheduler; charts read
 * "pending" until their first results are stored.
 */
export const POST = route(async (request: Request) => {
  const principal = await requireEditor(request);
  const body = await readBody(request, BUNDLE_BODY_MAX_BYTES);
  if (typeof body.digest !== 'string' || !body.digest) {
    throw badRequest('Preview the bundle first, and import with its digest');
  }
  if (
    body.keep !== undefined &&
    !(
      Array.isArray(body.keep) &&
      body.keep.every((key) => typeof key === 'string')
    )
  ) {
    throw badRequest('keep must be a list of "kind:name" strings');
  }
  const bundle = await bundleFrom(body);
  const report = await installBundle(bundle, principal, {
    replace: body.replace === true,
    publish: body.publish === true,
    digest: body.digest,
    source: sourceOf(body),
    keep: body.keep as string[] | undefined,
    archiveDashboards: body.archiveDashboards === true,
  });
  nudgeScheduler();
  return noStore(request, { report });
});
