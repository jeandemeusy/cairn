import {
  noStore,
  requireEditor,
  route,
} from '@/lib/api/handler';
import { badRequest } from '@/lib/api/errors';
import { IMAGE_MAX_BYTES } from '@/lib/viz/image-bytes';
import { storeImage } from '@/lib/viz/images';

export const dynamic = 'force-dynamic';

/**
 * Uploads an image: the raw bytes as the body, its type as the content type.
 * Answers its id, which an image tile then names. Editors only.
 */
export const POST = route(async (request: Request) => {
  const principal = await requireEditor(request);
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > IMAGE_MAX_BYTES)
    throw badRequest(`The image is larger than ${IMAGE_MAX_BYTES / 1024 / 1024} MB`);
  const bytes = new Uint8Array(await request.arrayBuffer());
  const image = await storeImage(
    bytes,
    request.headers.get('content-type') ?? undefined,
    principal,
  );
  return noStore(request, { image }, 201);
});
