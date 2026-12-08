import { badRequest } from '../api/errors';

/**
 * What an uploaded image may be, judged from its bytes. Shared by the upload
 * route, the bundle reader and the tests; no database in here.
 */

export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

export const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

export type ImageType = (typeof IMAGE_TYPES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isImageId = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

const startsWith = (bytes: Uint8Array, signature: number[], at = 0) =>
  signature.every((value, index) => bytes[at + index] === value);

/**
 * What the bytes are, from their first bytes, or null when they are none of the
 * accepted formats. The declared type is never trusted: it only has to agree.
 */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (
    startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
    return 'image/gif';
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  )
    return 'image/webp';
  return null;
}

/** Checks an upload and returns the type its bytes prove it to be. */
export function checkImage(bytes: Uint8Array, declared?: string): ImageType {
  if (!bytes.length) throw badRequest('The image is empty');
  if (bytes.length > IMAGE_MAX_BYTES)
    throw badRequest(
      `The image is larger than ${IMAGE_MAX_BYTES / 1024 / 1024} MB`,
    );
  const type = sniffImage(bytes);
  if (!type) throw badRequest('Use a PNG, JPEG, WebP or GIF image');
  if (declared && declared.split(';')[0].trim().toLowerCase() !== type)
    throw badRequest('The image is not of the type it was sent as');
  return type;
}

