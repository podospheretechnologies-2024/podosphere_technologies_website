import 'server-only';
import { z } from 'zod';
import {
  CAPTION_LANGUAGES,
  COUPON_PATTERN,
  PICTURE_FORMATS,
  PRODUCT_ID_PATTERN,
  PRODUCT_LAYOUTS,
  PRODUCT_LOOKS,
  PRODUCT_POST_LIMITS,
  VARIANT_ID_PATTERN,
} from '../../../config/product-post';

const productId = z.string().regex(PRODUCT_ID_PATTERN, 'Pick the product again');
const variantId = z
  .string()
  .regex(VARIANT_ID_PATTERN, 'Pick the variant again')
  .nullable()
  .optional();
const coupon = z
  .string()
  .trim()
  .regex(COUPON_PATTERN, 'A discount code has 3 to 20 letters and numbers, without spaces')
  .nullable()
  .optional();

const pictureName = z
  .string()
  .trim()
  .max(PRODUCT_POST_LIMITS.pictureName, 'The name on the picture is too long')
  .nullable()
  .optional();
/** What the screen shows for the product. The shop is read again and must say the same. */
const shown = z.object({
  price: z.number(),
  oldPrice: z.number().nullable(),
  from: z.boolean(),
  percent: z.number().nullable(),
  variant: z.string().max(1000).nullable(),
});
const item = { productId, variantId, pictureName, shown };

const design = {
  layout: z.enum(PRODUCT_LAYOUTS),
  look: z.enum(PRODUCT_LOOKS),
  language: z.enum(CAPTION_LANGUAGES),
  coupon,
};

export const productsQuerySchema = z.object({
  q: z.string().max(PRODUCT_POST_LIMITS.search).optional(),
  cursor: z.string().max(500).optional(),
  /** Only this product, with all it says about its variants. */
  id: productId.optional(),
});

export const productPreviewSchema = z.object({
  ...item,
  format: z.enum(PICTURE_FORMATS),
  ...design,
});

export type ProductPreviewBody = z.infer<typeof productPreviewSchema>;

const channelIds = z.array(z.string().min(1).max(64)).max(50).default([]);

export const saveProductPostSchema = z.object({
  /** One per press of "Save drafts", so a double click or a retry saves once. */
  requestId: z.uuid(),
  items: z
    .array(
      z.object({
        ...item,
        /** The person was told that it is sold out and wants the post anyway. */
        soldOutOk: z.boolean().default(false),
      })
    )
    .min(1, 'Pick a product first')
    .max(PRODUCT_POST_LIMITS.products, `Pick at most ${PRODUCT_POST_LIMITS.products} products`)
    .refine(
      (items) => new Set(items.map((item) => item.productId)).size === items.length,
      'Each product can only be picked once'
    ),
  ...design,
  caption: z
    .string()
    .trim()
    .min(1, 'Write a caption first')
    .max(PRODUCT_POST_LIMITS.caption, 'The caption is too long'),
  channels: z
    .object({ feed: channelIds, story: channelIds, pin: channelIds })
    .refine(({ feed, story, pin }) => feed.length + story.length + pin.length > 0, {
      message: 'Pick at least one channel',
    }),
  /** When the drafts are planned; left out, the next free posting time. */
  date: z.iso.datetime({ offset: true }).nullable().optional(),
  /** The person saw that a product is in another open post and wants this one as well. */
  duplicatesOk: z.boolean().default(false),
});

export type SaveProductPostBody = z.infer<typeof saveProductPostSchema>;
