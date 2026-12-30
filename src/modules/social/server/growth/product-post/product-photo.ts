import 'server-only';
import sharp from 'sharp';
import { HttpError } from '@/shared/server/http-error';
import { fetchPublicUrl, readBytesLimited } from '@/shared/server/public-fetch';
import { remember } from './remember';

const PHOTO_HOST = 'cdn.shopify.com';
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
/** Longest side that is kept: more than the largest picture needs. */
const MAX_SIDE = 2000;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const FORMATS = new Set(['jpeg', 'png', 'webp']);

export interface ProductPhoto {
  data: Buffer;
  width: number;
  height: number;
  /**
   * `contain`: a product on a plain or see-through background, shown whole on a card of the same
   * colour. `cover`: a real photo, which may fill its place and lose an edge.
   */
  mode: 'contain' | 'cover';
  /** Colour behind a `contain` photo; null when the photo is see-through and any colour will do. */
  backdrop: string | null;
}

const SAMPLE = 48;
const NEAR_WHITE = 232;

/** Looks at the outer edge of the photo: is there nothing but one pale colour, or nothing at all? */
async function edgeOf(photo: Buffer): Promise<Pick<ProductPhoto, 'mode' | 'backdrop'>> {
  const { data } = await sharp(photo, { limitInputPixels: MAX_PIXELS })
    .resize(SAMPLE, SAMPLE, { fit: 'fill' })
    .ensureAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [
    ...data.subarray((y * SAMPLE + x) * 4, (y * SAMPLE + x) * 4 + 4),
  ];
  const last = SAMPLE - 1;
  const corners = [at(1, 1), at(last - 1, 1), at(1, last - 1), at(last - 1, last - 1)];
  const clear = ([, , , alpha]: number[]) => alpha < 40;
  const pale = ([r, g, b, alpha]: number[]) =>
    alpha > 215 && Math.min(r, g, b) >= NEAR_WHITE && Math.max(r, g, b) - Math.min(r, g, b) <= 12;
  const edge = Array.from({ length: SAMPLE }, (_, i) => [
    at(i, 0),
    at(i, last),
    at(0, i),
    at(last, i),
  ]).flat();
  const mostly = (test: (pixel: number[]) => boolean) =>
    corners.every(test) && edge.filter(test).length >= edge.length * 0.6;

  if (mostly(clear)) return { mode: 'contain', backdrop: null };
  if (!mostly(pale)) return { mode: 'cover', backdrop: null };
  const mean = [0, 1, 2].map((channel) =>
    Math.round(corners.reduce((sum, pixel) => sum + pixel[channel], 0) / corners.length)
  );
  const backdrop = `#${mean.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  return { mode: 'contain', backdrop: backdrop.toUpperCase() };
}

/** Checks that the bytes are a picture we take, turns it upright and measures what is behind it. */
export async function readPhoto(bytes: Buffer): Promise<ProductPhoto> {
  try {
    const source = sharp(bytes, { limitInputPixels: MAX_PIXELS });
    const { format } = await source.metadata();
    if (!format || !FORMATS.has(format)) throw new Error('unexpected format');
    let upright = await source
      .rotate()
      .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb')
      .png({ compressionLevel: 3 })
      .toBuffer();
    const edge = await edgeOf(upright);
    if (edge.mode === 'contain') {
      // Shop photos often have a wide empty edge, which would make the product small on its card.
      upright = await sharp(upright)
        .trim({ threshold: 10 })
        .toBuffer()
        .catch(() => upright);
    } else {
      upright = await sharp(upright).jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer();
    }
    const { width, height } = await sharp(upright).metadata();
    return { data: upright, width, height, ...edge };
  } catch {
    throw new HttpError(
      422,
      'This product photo cannot be read. Use a JPG, PNG or WebP in Shopify.'
    );
  }
}

export function assertPhotoUrl(address: string): URL {
  let url: URL | null = null;
  try {
    url = new URL(address);
  } catch {
    // Same answer as for any other address that is not Shopify's.
  }
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.hostname !== PHOTO_HOST ||
    url.port ||
    url.username ||
    url.password
  ) {
    throw new HttpError(422, 'This product photo is not stored at Shopify, so it cannot be used.');
  }
  return url;
}

async function download(address: string): Promise<ProductPhoto> {
  const url = assertPhotoUrl(address);
  // Shopify makes the smaller copy, so the photo of a big camera stays under the size limit too.
  url.searchParams.set('width', String(MAX_SIDE));
  const notLoaded = () =>
    new HttpError(502, 'The product photo could not be loaded from Shopify. Try again.');
  const { response } = await fetchPublicUrl(url.href, {
    headers: { Accept: 'image/jpeg,image/png,image/webp' },
    timeoutMs: TIMEOUT_MS,
    maxRedirects: 0,
  }).catch(() => {
    throw notLoaded();
  });
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  if (response.status !== 200) {
    await response.body?.cancel();
    throw notLoaded();
  }
  if (!TYPES.has(type)) {
    await response.body?.cancel();
    throw new HttpError(
      422,
      'This product photo cannot be read. Use a JPG, PNG or WebP in Shopify.'
    );
  }
  const bytes = await readBytesLimited(response, MAX_BYTES + 1).catch(() => {
    throw notLoaded();
  });
  if (bytes.byteLength > MAX_BYTES) {
    throw new HttpError(
      422,
      'This product photo is larger than 8 MB. Use a smaller one in Shopify.'
    );
  }
  return readPhoto(bytes);
}

const photos = remember<ProductPhoto>({ size: 10, ms: 10 * 60 * 1000 });

/** The photo of a product. Kept for some minutes: every change of a preview needs it again. */
export function productPhoto(address: string): Promise<ProductPhoto> {
  return photos(address, () => download(address));
}
