import { baseProvider } from './channel-traits';

/** "Product posts" on the Growth desk: pictures and draft posts from products of the client's store. */
export const PRODUCT_POST_PATH = '/product-post';

export const PRODUCT_LAYOUTS = ['price-card', 'offer', 'new-arrival', 'clean'] as const;
export type ProductLayout = (typeof PRODUCT_LAYOUTS)[number];
export const PRODUCT_LAYOUT_LABELS: Record<ProductLayout, string> = {
  'price-card': 'Price card',
  offer: 'Offer',
  'new-arrival': 'New arrival',
  clean: 'Clean',
};

export const PRODUCT_LOOKS = ['brand', 'light', 'dark'] as const;
export type ProductLook = (typeof PRODUCT_LOOKS)[number];
export const PRODUCT_LOOK_LABELS: Record<ProductLook, string> = {
  brand: 'Brand colour',
  light: 'Light',
  dark: 'Dark',
};

export const PICTURE_FORMATS = ['feed', 'story', 'pin'] as const;
export type PictureFormat = (typeof PICTURE_FORMATS)[number];

export const PICTURE_FORMAT_INFO: Record<
  PictureFormat,
  { label: string; width: number; height: number; providers: readonly string[] }
> = {
  feed: {
    label: 'Feed',
    width: 1080,
    height: 1350,
    providers: ['instagram', 'facebook', 'linkedin', 'threads'],
  },
  story: { label: 'Story', width: 1080, height: 1920, providers: ['instagram', 'facebook'] },
  pin: { label: 'Pin', width: 1000, height: 1500, providers: ['pinterest'] },
};

/** Whether a channel can take a picture of this format. */
export function takesFormat(providerIdentifier: string, format: PictureFormat): boolean {
  return PICTURE_FORMAT_INFO[format].providers.includes(baseProvider(providerIdentifier));
}

export const CAPTION_LANGUAGES = ['english', 'hindi', 'hinglish'] as const;
export type CaptionLanguage = (typeof CAPTION_LANGUAGES)[number];
export const CAPTION_LANGUAGE_LABELS: Record<CaptionLanguage, string> = {
  english: 'English',
  hindi: 'हिन्दी',
  hinglish: 'Hinglish',
};

export const PRODUCT_POST_LIMITS = {
  /** Instagram and Facebook take ten pictures in one carousel. */
  products: 10,
  /** One story is one post, so only the first few products get one. */
  stories: 3,
  caption: 2200,
  search: 80,
  /** The short name that a person may write for the picture. */
  pictureName: 80,
} as const;

/** What a shop's discount code may look like here. It is only written on the picture, never checked. */
export const COUPON_PATTERN = /^[A-Za-z0-9_-]{3,20}$/;

/** A product counts as new for this long after it came online. */
export const NEW_ARRIVAL_DAYS = 30;

export const PRODUCT_ID_PATTERN = /^gid:\/\/shopify\/Product\/\d{1,20}$/;
export const VARIANT_ID_PATTERN = /^gid:\/\/shopify\/ProductVariant\/\d{1,20}$/;

/** Header of a preview: what a person should know about the picture, as a JSON list, URI encoded. */
export const PICTURE_WARNINGS_HEADER = 'X-Picture-Warnings';
