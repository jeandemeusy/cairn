/**
 * Image tiles: what an upload may be (judged from its bytes), and, against real
 * PostgreSQL, upload, saving into a dashboard, who may read the picture, and
 * its trip through a bundle. The database part is skipped without
 * TEST_ADMIN_DATABASE_URL.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  adminUrl,
  context,
  cookieFrom,
  createTestDatabases,
  request,
} from './support';
import {
  checkImage,
  IMAGE_MAX_BYTES,
  sniffImage,
} from '../lib/viz/image-bytes';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1');
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from('WEBPVP8 '),
]);

describe('image bytes', () => {
  it('recognizes the four raster formats from their first bytes', () => {
    assert.equal(sniffImage(PNG), 'image/png');
    assert.equal(sniffImage(JPEG), 'image/jpeg');
    assert.equal(sniffImage(GIF), 'image/gif');
    assert.equal(sniffImage(WEBP), 'image/webp');
  });

  it('refuses SVG, text and anything else, whatever it is called', () => {
    for (const bytes of [
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      Buffer.from('<html></html>'),
      Buffer.from('GIF87b'),
      Buffer.from('RIFF....WAVE'),
    ])
      assert.throws(() => checkImage(bytes, 'image/png'));
  });

  it('refuses an upload that is not what it says it is', () => {
    assert.throws(() => checkImage(PNG, 'image/jpeg'), /not of the type/);
    assert.equal(checkImage(PNG, 'image/png; charset=binary'), 'image/png');
    assert.equal(checkImage(PNG), 'image/png');
  });

  it('refuses an empty image and one over the cap', () => {
    assert.throws(() => checkImage(new Uint8Array(0)), /empty/);
    const big = new Uint8Array(IMAGE_MAX_BYTES + 1);
    big.set(PNG);
    assert.throws(() => checkImage(big, 'image/png'), /larger/);
  });
});

type Json = Record<string, unknown>;
const PASSWORD = 'correct horse battery staple';

describe(
  'image tiles',
  { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
  () => {
    let cookie = '';
    let routes: {
      login: typeof import('../app/api/v1/auth/login/route');
      images: typeof import('../app/api/v1/images/route');
      image: typeof import('../app/api/v1/images/[id]/route');
      dashboards: typeof import('../app/api/v1/dashboards/route');
      dashboard: typeof import('../app/api/v1/dashboards/[slug]/route');
      widgets: typeof import('../app/api/v1/dashboards/[slug]/widgets/route');
      exported: typeof import('../app/api/v1/dashboards/[slug]/bundle/route');
      preview: typeof import('../app/api/v1/bundles/preview/route');
      bundles: typeof import('../app/api/v1/bundles/route');
    };
    let app: typeof import('../lib/db/app');
    let imageId = '';

    const upload = (bytes: Uint8Array, type: string, signedIn = true) => {
      const headers = new Headers({
        host: 'cairn.test',
        origin: 'https://cairn.test',
        'content-type': type,
        'x-forwarded-for': '203.0.113.7',
      });
      if (signedIn) headers.set('cookie', cookie);
      return routes.images.POST(
        new Request('https://cairn.test/api/v1/images', {
          method: 'POST',
          headers,
          body: Buffer.from(bytes),
        }),
        undefined as never,
      );
    };
    const read = (id: string, signedIn: boolean) =>
      routes.image.GET(
        request('GET', `/api/v1/images/${id}`, {
          cookie: signedIn ? cookie : undefined,
        }),
        context({ id }),
      );
    const layout = (widgets: Json[]) =>
      routes.widgets.PUT(
        request('PUT', '/api/v1/dashboards/pictures/widgets', {
          cookie,
          body: { widgets },
        }),
        context({ slug: 'pictures' }),
      );

    before(async () => {
      const databases = await createTestDatabases('cairn_i');
      const password = await import('../lib/auth/password');
      process.env.APP_DATABASE_URL = databases.appUrl;
      process.env.APP_CHARTS_DATABASE_URL = databases.chartsUrl;
      process.env.DATA_SOURCES = JSON.stringify([
        { id: 'jura', label: 'Jura', databaseUrl: databases.readOnly.jura },
      ]);
      process.env.CAIRN_EDITOR_PASSWORD_HASH =
        await password.hashPassword(PASSWORD);
      app = await import('../lib/db/app');
      routes = {
        login: await import('../app/api/v1/auth/login/route'),
        images: await import('../app/api/v1/images/route'),
        image: await import('../app/api/v1/images/[id]/route'),
        dashboards: await import('../app/api/v1/dashboards/route'),
        dashboard: await import('../app/api/v1/dashboards/[slug]/route'),
        widgets: await import('../app/api/v1/dashboards/[slug]/widgets/route'),
        exported: await import('../app/api/v1/dashboards/[slug]/bundle/route'),
        preview: await import('../app/api/v1/bundles/preview/route'),
        bundles: await import('../app/api/v1/bundles/route'),
      };
      cookie = cookieFrom(
        await routes.login.POST(
          request('POST', '/api/v1/auth/login', {
            body: { password: PASSWORD },
          }),
          undefined,
        ),
      );
      const created = await routes.dashboards.POST(
        request('POST', '/api/v1/dashboards', {
          cookie,
          body: { slug: 'pictures', title: 'Pictures' },
        }),
        undefined,
      );
      assert.equal(created.status, 201);
    });

    after(async () => {
      await app?.closeAppDb();
    });

    it('stores an upload and answers its id', async () => {
      const response = await upload(PNG, 'image/png');
      assert.equal(response.status, 201);
      const { image } = (await response.json()) as {
        image: { id: string; contentType: string };
      };
      assert.equal(image.contentType, 'image/png');
      imageId = image.id;
    });

    it('refuses uploads that are not pictures, or not from an editor', async () => {
      assert.equal(
        (await upload(Buffer.from('<svg/>'), 'image/svg+xml')).status,
        400,
      );
      assert.equal((await upload(PNG, 'image/jpeg')).status, 400);
      assert.equal((await upload(PNG, 'image/png', false)).status, 401);
    });

    it('saves an image tile, and refuses one with no picture behind it', async () => {
      const saved = await layout([
        {
          kind: 'image',
          text: imageId,
          width: 4,
          height: 240,
          options: { alt: 'A pixel', fit: 'cover' },
        },
      ]);
      assert.equal(saved.status, 200);
      const { dashboard } = (await saved.json()) as {
        dashboard: {
          widgets: Array<{ kind: string; text: string; options: Json }>;
        };
      };
      assert.equal(dashboard.widgets[0].kind, 'image');
      assert.equal(dashboard.widgets[0].text, imageId);
      assert.equal(dashboard.widgets[0].options.fit, 'cover');
      for (const text of ['', 'not-an-id', crypto.randomUUID()])
        assert.equal(
          (
            await layout([
              { kind: 'image', text, width: 4, height: 240, options: {} },
            ])
          ).status,
          400,
        );
      assert.equal(
        (
          await layout([
            {
              kind: 'image',
              text: imageId,
              width: 4,
              height: 240,
              options: { fit: 'stretch' },
            },
          ])
        ).status,
        400,
      );
      await layout([
        { kind: 'image', text: imageId, width: 4, height: 240, options: {} },
      ]);
    });

    it('shows a picture on a private dashboard to editors only', async () => {
      const editor = await read(imageId, true);
      assert.equal(editor.status, 200);
      assert.equal(editor.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await editor.arrayBuffer()), PNG);
      assert.equal(editor.headers.get('cache-control'), 'private, no-store');
      assert.equal((await read(imageId, false)).status, 404);
    });

    it('shows it to everyone once the dashboard is public, inertly', async () => {
      await routes.dashboard.PATCH(
        request('PATCH', '/api/v1/dashboards/pictures', {
          cookie,
          body: { visibility: 'public' },
        }),
        context({ slug: 'pictures' }),
      );
      const anyone = await read(imageId, false);
      assert.equal(anyone.status, 200);
      assert.equal(anyone.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(
        anyone.headers.get('cache-control'),
        'private, max-age=3600',
      );
      assert.equal(
        (await read(imageId, true)).headers.get('cache-control'),
        'private, max-age=3600',
        'a picture anyone can read is kept for editors too',
      );
      assert.match(
        anyone.headers.get('content-security-policy') ?? '',
        /sandbox/,
      );
    });

    it('refuses an oversize upload with 413, declared or streamed', async () => {
      const big = new Uint8Array(IMAGE_MAX_BYTES + 1);
      big.set(PNG);
      assert.equal((await upload(big, 'image/png')).status, 413);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(big.slice(0, 1_000_000));
          controller.enqueue(big.slice(1_000_000));
          controller.close();
        },
      });
      const streamed = await routes.images.POST(
        new Request('https://cairn.test/api/v1/images', {
          method: 'POST',
          headers: {
            host: 'cairn.test',
            origin: 'https://cairn.test',
            'content-type': 'image/png',
            'x-forwarded-for': '203.0.113.7',
            cookie,
          },
          body: stream,
          duplex: 'half',
        } as RequestInit),
        undefined as never,
      );
      assert.equal(streamed.status, 413);
    });

    it('keeps an unsaved upload to editors, and 404s an unknown id', async () => {
      const lone = (await (await upload(PNG, 'image/png')).json()) as {
        image: { id: string };
      };
      assert.equal((await read(lone.image.id, false)).status, 404);
      assert.equal((await read(lone.image.id, true)).status, 200);
      assert.equal((await read(crypto.randomUUID(), true)).status, 404);
      assert.equal((await read('nope', true)).status, 404);
    });

    it('carries the picture in a bundle and restores it on import', async () => {
      const response = await routes.exported.GET(
        request('GET', '/api/v1/dashboards/pictures/bundle', { cookie }),
        context({ slug: 'pictures' }),
      );
      assert.equal(response.status, 200);
      const bundle = (await response.json()) as {
        dashboards: Array<{ widgets: Array<Json> }>;
      };
      const widget = bundle.dashboards[0].widgets[0] as {
        kind: string;
        image: { contentType: string; data: string };
      };
      assert.equal(widget.kind, 'image');
      assert.equal(widget.image.contentType, 'image/png');
      assert.deepEqual(Buffer.from(widget.image.data, 'base64'), PNG);

      // Another Cairn: the same bundle under another slug.
      bundle.dashboards[0] = {
        ...bundle.dashboards[0],
        slug: 'copy',
        title: 'Copy',
      } as never;
      const source = { bundle: { ...bundle, name: 'copied' } };
      const post = (
        handler: { POST: (r: Request, c: undefined) => Promise<Response> },
        path: string,
        payload: Json,
      ) =>
        handler.POST(
          request('POST', path, { cookie, body: payload }),
          undefined,
        );
      const shown = await post(
        routes.preview,
        '/api/v1/bundles/preview',
        source,
      );
      assert.equal(shown.status, 200);
      const { plan } = (await shown.json()) as { plan: { digest: string } };
      const done = await post(routes.bundles, '/api/v1/bundles', {
        ...source,
        digest: plan.digest,
      });
      assert.equal(done.status, 200);
      const copy = await routes.dashboard.GET(
        request('GET', '/api/v1/dashboards/copy', { cookie }),
        context({ slug: 'copy' }),
      );
      const { dashboard } = (await copy.json()) as {
        dashboard: { widgets: Array<{ kind: string; text: string }> };
      };
      assert.equal(dashboard.widgets[0].kind, 'image');
      const restored = await read(dashboard.widgets[0].text, true);
      assert.deepEqual(Buffer.from(await restored.arrayBuffer()), PNG);
    });

    it('rejects a bundle whose picture is not one', async () => {
      const bundle = {
        format: 'cairn-bundle',
        version: 1,
        name: 'bad',
        title: 'Bad',
        description: '',
        lists: [],
        queries: [],
        charts: [],
        dashboards: [
          {
            slug: 'bad',
            title: 'Bad',
            description: '',
            variables: [],
            widgets: [
              {
                kind: 'image',
                image: {
                  contentType: 'image/png',
                  data: Buffer.from('<svg/>').toString('base64'),
                },
              },
            ],
          },
        ],
      };
      const shown = await routes.preview.POST(
        request('POST', '/api/v1/bundles/preview', {
          cookie,
          body: { bundle },
        }),
        undefined,
      );
      assert.equal(shown.status, 400);
    });
  },
);
