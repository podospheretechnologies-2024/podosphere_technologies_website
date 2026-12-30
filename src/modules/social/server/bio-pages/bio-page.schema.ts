import 'server-only';
import { z } from 'zod';
import {
  BIO_LINK_LABEL_MAX_LENGTH,
  BIO_LINK_URL_MAX_LENGTH,
  BIO_PAGE_HEADLINE_MAX_LENGTH,
  BIO_PAGE_MAX_LINKS,
  BIO_PAGE_SLUG_MAX_LENGTH,
  BIO_PAGE_THEMES,
  BIO_PAGE_TITLE_MAX_LENGTH,
} from '../../config/settings';
import {
  BIO_BLOCKS,
  BIO_BUTTON_STYLES,
  BIO_FONTS,
  BIO_LIMITS,
  BIO_NETWORKS,
  OWN_MEDIA_PATTERN,
} from '../../config/bio';
import { PRODUCT_ID_PATTERN, VARIANT_ID_PATTERN } from '../../config/product-post';
import { isBioImage } from '../../lib/bio-image';

export function isHttpsUrl(value: string): boolean {
  return /^https:\/\//i.test(value) && URL.canParse(value);
}

const isHttpUrl = (value: string): boolean =>
  URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol);

const httpUrl = z
  .string()
  .trim()
  .min(1, 'Add a link URL')
  .max(BIO_LINK_URL_MAX_LENGTH, 'Link URL is too long')
  .refine(isHttpUrl, 'Enter a valid http(s) URL');

const bioLinkSchema = z.object({
  id: z.string().optional(),
  label: z
    .string()
    .trim()
    .min(1, 'Name the button')
    .max(BIO_LINK_LABEL_MAX_LENGTH, 'Button label is too long'),
  url: httpUrl,
});

const httpsUrl = z
  .string()
  .trim()
  .max(BIO_LINK_URL_MAX_LENGTH, 'The address is too long')
  .refine(isHttpsUrl, 'Enter an address that starts with https://');

const colour = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Write a colour as # and six letters or numbers, like #17423B');

const picture = z
  .string()
  .trim()
  .max(BIO_LINK_URL_MAX_LENGTH, 'The address of the picture is too long')
  .refine(isBioImage, 'Pick the picture from the media library')
  .nullable();

/** Pages from before the media library have any address here; the service lets only those stay. */
const avatar = z
  .string()
  .trim()
  .max(BIO_LINK_URL_MAX_LENGTH, 'The address of the picture is too long')
  .refine(
    (value) => isBioImage(value) || isHttpUrl(value),
    'Pick the picture from the media library'
  );

/** Also reads the stored look, so nothing else can ever reach the public page. */
export const bioLookSchema = z.object({
  background: colour,
  button: colour,
  buttonStyle: z.enum(BIO_BUTTON_STYLES),
  font: z.enum(BIO_FONTS),
  logoUrl: picture,
  coverUrl: picture,
  socials: z
    .array(z.object({ network: z.enum(BIO_NETWORKS), url: httpsUrl }))
    .max(BIO_LIMITS.socials, `Add at most ${BIO_LIMITS.socials} social links`),
});

const itemId = z.string().max(64).optional();
const productId = z.string().regex(PRODUCT_ID_PATTERN, 'Pick the product again');
const variantId = z.string().regex(VARIANT_ID_PATTERN, 'Pick the variant again').nullish();

const bioItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('product'), id: itemId, productId, variantId }),
  z
    .object({
      kind: z.literal('post'),
      id: itemId,
      postGroup: z.string().min(1).max(64),
      productId: productId.nullish(),
      variantId,
      url: httpsUrl.nullish(),
      coverUrl: z
        .string()
        .max(BIO_LINK_URL_MAX_LENGTH)
        .regex(OWN_MEDIA_PATTERN, 'Pick the cover from the media library')
        .nullish(),
    })
    .refine((item) => item.productId || item.url, 'Pick a product or write a link for each post'),
]);

const bioItemsSchema = z.array(bioItemSchema).superRefine((items, ctx) => {
  const refuse = (message: string) => ctx.addIssue({ code: 'custom', message });
  const products = items.filter((item) => item.kind === 'product');
  const posts = items.filter((item) => item.kind === 'post');
  if (products.length > BIO_LIMITS.products) {
    refuse(`Add at most ${BIO_LIMITS.products} products`);
  }
  if (posts.length > BIO_LIMITS.posts) refuse(`Add at most ${BIO_LIMITS.posts} posts`);
  const keys = products.map((item) => `${item.productId} ${item.variantId ?? ''}`);
  if (new Set(keys).size < keys.length) refuse('A product is on the page twice');
  if (new Set(posts.map((item) => item.postGroup)).size < posts.length) {
    refuse('A post is on the page twice');
  }
});

export const saveBioPageSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'Use lowercase letters, numbers and hyphens only')
    .max(BIO_PAGE_SLUG_MAX_LENGTH, 'Link is too long')
    .optional(),
  title: z
    .string()
    .trim()
    .min(1, 'Add a title')
    .max(BIO_PAGE_TITLE_MAX_LENGTH, 'Title is too long'),
  headline: z
    .string()
    .trim()
    .max(BIO_PAGE_HEADLINE_MAX_LENGTH, 'Headline is too long')
    .nullish()
    .transform((value) => value || null),
  avatarUrl: avatar.nullish().transform((value) => value || null),
  theme: z.enum(BIO_PAGE_THEMES).default('light'),
  published: z.boolean().default(false),
  links: z.array(bioLinkSchema).max(BIO_PAGE_MAX_LINKS, 'Too many links').default([]),
  // Left out, these stay as they are.
  look: bioLookSchema.nullable().optional(),
  layout: z.array(z.enum(BIO_BLOCKS)).max(BIO_BLOCKS.length).optional(),
  noindex: z.boolean().optional(),
  items: bioItemsSchema.optional(),
});

export type SaveBioPageBody = z.infer<typeof saveBioPageSchema>;
export type SaveBioLinkBody = z.infer<typeof bioLinkSchema>;
export type SaveBioItemBody = z.infer<typeof bioItemSchema>;
