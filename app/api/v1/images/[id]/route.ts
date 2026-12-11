import { audienceFor, route } from '@/lib/api/handler';
import { readImage } from '@/lib/viz/images';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

/**
 * The image bytes. Readable by anyone for an image on a public or unlisted
 * dashboard, by editors otherwise. The type is the one its bytes proved on
 * upload; the sandboxing policy keeps it inert if it is ever opened directly.
 */
export const GET = route(async (request: Request, context: Context) => {
  const { id } = await context.params;
  const audience = await audienceFor(request);
  const image = await readImage(id, audience);
  return new Response(new Uint8Array(image.data), {
    headers: {
      'content-type': image.contentType,
      'content-length': String(image.data.length),
      // Only a picture anyone may read is kept; one an editor alone can see
      // must not outlive their session in a browser cache.
      'cache-control': image.public
        ? 'private, max-age=3600'
        : 'private, no-store',
      vary: 'Cookie, Authorization',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
});
