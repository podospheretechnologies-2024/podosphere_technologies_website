/** The link-in-bio page: products, "Shop the post" tiles and the client's own look. */
export const BIO_BLOCKS = ['shop', 'posts', 'links'] as const;
export type BioBlock = (typeof BIO_BLOCKS)[number];
export const BIO_BLOCK_LABELS: Record<BioBlock, string> = {
  shop: 'Shop',
  posts: 'Shop the post',
  links: 'Links',
};

export const BIO_ITEM_KINDS = ['product', 'post'] as const;
export type BioItemKind = (typeof BIO_ITEM_KINDS)[number];

export const BIO_BUTTON_STYLES = ['rounded', 'pill', 'square', 'outline'] as const;
export type BioButtonStyle = (typeof BIO_BUTTON_STYLES)[number];
export const BIO_BUTTON_STYLE_LABELS: Record<BioButtonStyle, string> = {
  rounded: 'Rounded',
  pill: 'Pill',
  square: 'Square',
  outline: 'Outline',
};

/**
 * Letters a page can use. The first two are fonts the app loads already; the third is the serif of
 * the phone itself. Hindi text always falls back to the phone's own Hindi letters.
 */
export const BIO_FONTS = ['geist', 'jakarta', 'serif'] as const;
export type BioFont = (typeof BIO_FONTS)[number];
export const BIO_FONT_LABELS: Record<BioFont, string> = {
  geist: 'Modern',
  jakarta: 'Friendly',
  serif: 'Classic',
};
/** Set by components/bio/fonts.ts on the pages that show a bio page. */
export const BIO_JAKARTA_VARIABLE = '--font-bio-jakarta';
export const BIO_FONT_STACKS: Record<BioFont, string> = {
  geist: 'var(--font-geist-sans), system-ui, sans-serif',
  jakarta: `var(${BIO_JAKARTA_VARIABLE}), var(--font-geist-sans), system-ui, sans-serif`,
  serif: 'ui-serif, Georgia, "Noto Serif", "Times New Roman", serif',
};

export const BIO_NETWORKS = [
  'instagram',
  'facebook',
  'youtube',
  'whatsapp',
  'pinterest',
  'threads',
  'linkedin',
  'x',
  'website',
] as const;
export type BioNetwork = (typeof BIO_NETWORKS)[number];
export const BIO_NETWORK_LABELS: Record<BioNetwork, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  whatsapp: 'WhatsApp',
  pinterest: 'Pinterest',
  threads: 'Threads',
  linkedin: 'LinkedIn',
  x: 'X',
  website: 'Website',
};

export const BIO_LIMITS = {
  /** Also the most products that one visit may read again from Shopify. */
  products: 12,
  posts: 12,
  socials: 6,
} as const;

const MINUTE_MS = 60 * 1000;
/** A visit reads prices again that are older than this. */
export const BIO_PRICE_REFRESH_MS = 30 * MINUTE_MS;
/** How long such a visit may wait for them; after that the page goes out with what is known. */
export const BIO_PRICE_WAIT_MS = 1500;
/** A price that was not confirmed for this long is not shown any more. */
export const BIO_PRICE_MAX_AGE_MS = 2 * 60 * MINUTE_MS;

/** Photos of a Shopify store; its image server also makes small copies of them. */
export const SHOPIFY_IMAGE_HOST = 'cdn.shopify.com';
/** Files of the app's own media library. */
export const OWN_MEDIA_PATTERN = /^\/api\/social\/media\/files(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;
