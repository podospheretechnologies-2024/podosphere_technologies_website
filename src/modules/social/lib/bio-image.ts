import { OWN_MEDIA_PATTERN, SHOPIFY_IMAGE_HOST } from '../config/bio';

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

/** A small copy, which Shopify's own image server makes. Other pictures stay as they are. */
export function imageAtWidth(url: string, width: number): string {
  if (!isShopifyImage(url)) return url;
  const sized = new URL(url);
  sized.searchParams.set('width', String(width));
  return sized.href;
}

/** `srcset` with the sizes a phone and a sharp phone screen need; undefined for our own files. */
export function imageSrcSet(url: string, widths: readonly number[]): string | undefined {
  if (!isShopifyImage(url)) return undefined;
  return widths.map((width) => `${imageAtWidth(url, width)} ${width}w`).join(', ');
}
