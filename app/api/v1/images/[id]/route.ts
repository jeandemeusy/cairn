import { optionalEditor, route } from '@/lib/api/handler';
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
  const editor = Boolean(await optionalEditor(request));
  const image = await readImage(id, editor);
  return new Response(new Uint8Array(image.data), {
    headers: {
      'content-type': image.contentType,
      'content-length': String(image.data.length),
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
});
