import { noStore, readBytes, requireEditor, route } from '@/lib/api/handler';
import { IMAGE_MAX_BYTES } from '@/lib/viz/image-bytes';
import { storeImage } from '@/lib/viz/images';

export const dynamic = 'force-dynamic';

/**
 * Uploads an image: the raw bytes as the body, its type as the content type.
 * Answers its id, which an image tile then names. Editors only.
 */
export const POST = route(async (request: Request) => {
  const principal = await requireEditor(request);
  // Capped on the stream: a missing or false Content-Length buys nothing.
  const bytes = await readBytes(request, IMAGE_MAX_BYTES);
  const image = await storeImage(
    bytes,
    request.headers.get('content-type') ?? undefined,
    principal,
  );
  return noStore(request, { image }, 201);
});
