import { OWN_MEDIA_PATTERN, SHOPIFY_IMAGE_HOST } from '../config/bio';
import { MEDIA_COPY_WIDTHS } from '../config/media';

const isShopifyImage = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { protocol, host, username } = new URL(value);
  return protocol === 'https:' && host === SHOPIFY_IMAGE_HOST && username === '';
};

/** Pictures a bio page may load: the shop's own photos and files of the app's media library. */
export function isBioImage(value: string): boolean {
  return OWN_MEDIA_PATTERN.test(value) || isShopifyImage(value);
}

/** The same picture as the page stores it: a file of this app without the app's own address. */
export function toBioImage(value: string | null | undefined, origin: string): string | null {
  const url = value?.trim() ?? '';
  const own = url.startsWith(`${origin}/`) ? url.slice(origin.length) : url;
  return isBioImage(own) ? own : null;
}

/** Only a few widths, so nobody can make the server draw or store any number of copies. */
const copyWidth = (width: number): number =>
  MEDIA_COPY_WIDTHS.find((copy) => copy >= width) ?? MEDIA_COPY_WIDTHS.at(-1)!;

/** A small copy, from Shopify's image server or our files route. Other pictures stay as they are. */
export function imageAtWidth(url: string, width: number): string {
  if (OWN_MEDIA_PATTERN.test(url)) return `${url}?w=${copyWidth(width)}`;
  if (!isShopifyImage(url)) return url;
  const sized = new URL(url);
  sized.searchParams.set('width', String(width));
  return sized.href;
}

/** `srcset` with the sizes a phone and a sharp phone screen need. */
export function imageSrcSet(url: string, widths: readonly number[]): string | undefined {
  if (!isBioImage(url)) return undefined;
  const sizes = isShopifyImage(url) ? widths : [...new Set(widths.map(copyWidth))];
  return sizes.map((width) => `${imageAtWidth(url, width)} ${width}w`).join(', ');
}
