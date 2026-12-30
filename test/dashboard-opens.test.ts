import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { newVisit } from '../app/(studio)/new-visit';
import { adminUrl, context, createTestDatabases, request } from './support';

describe('new visits', () => {
  it('counts one opening per browser and half hour', () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    };
    const start = 1_800_000_000_000;
    assert.equal(newVisit('shop', storage, start), true);
    assert.equal(newVisit('shop', storage, start + 29 * 60_000), false);
    assert.equal(newVisit('stock', storage, start + 29 * 60_000), true);
    assert.equal(newVisit('shop', storage, start + 30 * 60_000), true);
  });

  it('counts every opening when nothing can be kept', () => {
    const refuse = () => {
      throw new Error('storage is off');
    };
    const storage = { getItem: refuse, setItem: refuse };
    assert.equal(newVisit('shop', storage), true);
    assert.equal(newVisit('shop', storage), true);
  });
});

describe(
  'dashboard openings',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let db: typeof import('../lib/db/app');
    let store: typeof import('../lib/viz/store');
    let limits: typeof import('../lib/api/rate-limit');
    let opens: typeof import('../app/api/v1/dashboards/[slug]/opens/route');

    before(async () => {
      const databases = await createTestDatabases('cairn_opens');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      db = await import('../lib/db/app');
      store = await import('../lib/viz/store');
      limits = await import('../lib/api/rate-limit');
      opens = await import('../app/api/v1/dashboards/[slug]/opens/route');
      await (
        await db.appDb()
      ).query(
        `INSERT INTO dashboards (slug, title, visibility)
         VALUES ('seen', 'Seen', 'public'), ('hidden', 'Hidden', 'private')`,
      );
    });

    after(async () => {
      if (db) await db.closeAppDb();
    });

    const open = async (slug: string, headers?: Record<string, string>) => {
      const sent = request('POST', `/api/v1/dashboards/${slug}/opens`);
      for (const [name, value] of Object.entries(headers ?? {}))
        sent.headers.set(name, value);
      return (await opens.POST(sent, context({ slug }))).status;
    };
    const counted = async (audience: 'editor' | 'member' | 'public') =>
      (await store.listDashboards(audience)).find(
        (dashboard) => dashboard.slug === 'seen',
      )?.opens;

    it('adds up the last 30 days, for editors only', async () => {
      assert.equal(await counted('editor'), 0);
      assert.equal(await open('seen'), 200);
      assert.equal(await open('seen'), 200);
      const connection = await db.appDb();
      await connection.query(
        `INSERT INTO dashboard_opens (dashboard_id, day, opens)
         SELECT id, current_date - ago, 5 FROM dashboards, (VALUES (29), (30)) AS d (ago)
         WHERE slug = 'seen'`,
      );
      assert.equal(await counted('editor'), 7);
      assert.equal(await counted('member'), undefined);
      assert.equal(await counted('public'), undefined);
    });

    it('refuses what the reader cannot see, other sites and floods', async () => {
      assert.equal(await open('hidden'), 404);
      assert.equal(await open('nowhere'), 404);
      assert.equal(await open('seen', { 'sec-fetch-site': 'cross-site' }), 403);
      limits.resetReadLimits();
      for (let sent = 0; sent < 10; sent += 1)
        assert.equal(await open('seen'), 200);
      assert.equal(await open('seen'), 429);
    });
  },
);
