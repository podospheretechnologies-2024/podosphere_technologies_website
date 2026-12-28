import 'server-only';
import sharp from 'sharp';
import type { PublishMedia } from '../../core/social-provider.interface';
import { ImagePageError, INPUT_LIMITS } from './images-to-pdf';

/** What LinkedIn takes. `application/octet-stream` is a file whose type we never saved. */
const ACCEPTED_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'application/octet-stream',
]);
const JPEG_QUALITY = 90;

/** The image as it is, or as JPEG (PNG when it can be see-through) when LinkedIn refuses its type. */
export async function linkedinImage(
  media: Pick<PublishMedia, 'mimeType' | 'read'>
): Promise<{ data: Buffer; mimeType: string }> {
  const original = await media.read();
  if (ACCEPTED_TYPES.has(media.mimeType.toLowerCase())) {
    return { data: original, mimeType: media.mimeType };
  }
  try {
    const { hasAlpha } = await sharp(original, INPUT_LIMITS).metadata();
    const image = sharp(original, INPUT_LIMITS).rotate().toColourspace('srgb');
    return hasAlpha
      ? { data: await image.png().toBuffer(), mimeType: 'image/png' }
      : {
          data: await image.jpeg({ quality: JPEG_QUALITY }).toBuffer(),
          mimeType: 'image/jpeg',
        };
  } catch {
    throw new ImagePageError(
      'An image could not be made ready for LinkedIn. It is damaged or too large; use a JPEG or PNG.'
    );
  }
}
