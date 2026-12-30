/** "Reviews" on the Growth desk: a customer's review as a picture, and the client's Google review link. */
export const REVIEW_CARD_PATH = '/review-card';

export const REVIEW_LAYOUTS = ['quote', 'photo', 'minimal'] as const;
export type ReviewLayout = (typeof REVIEW_LAYOUTS)[number];
export const REVIEW_LAYOUT_LABELS: Record<ReviewLayout, string> = {
  quote: 'Big quote',
  photo: 'With photo',
  minimal: 'Minimal',
};

export const REVIEW_SOURCES = [
  'google',
  'shopify',
  'instagram',
  'facebook',
  'whatsapp',
  'other',
] as const;
export type ReviewSource = (typeof REVIEW_SOURCES)[number];
export const REVIEW_SOURCE_LABELS: Record<ReviewSource, string> = {
  google: 'Google',
  shopify: 'Online store',
  instagram: 'Instagram',
  facebook: 'Facebook',
  whatsapp: 'WhatsApp',
  other: 'Somewhere else',
};

export const REVIEW_LIMITS = {
  /** The longest text that is easy to read on every picture. */
  words: 320,
  /** What can be pasted, before it is shortened. */
  pasted: 4000,
  /** The longest message from the inbox. Facebook takes comments of 8000. */
  message: 10_000,
  firstName: 40,
  consentNote: 255,
  caption: 2200,
} as const;

/** Lengths a person can shorten a review to. */
export const REVIEW_LENGTHS = [REVIEW_LIMITS.words, 160] as const;
export type ReviewLength = (typeof REVIEW_LENGTHS)[number];

export const MAX_STARS = 5;

export const QR_PNG_SIZES = [1024, 2048] as const;
export type QrPngSize = (typeof QR_PNG_SIZES)[number];
