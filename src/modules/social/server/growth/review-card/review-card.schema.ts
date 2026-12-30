import 'server-only';
import { z } from 'zod';
import { CAPTION_LANGUAGES, PICTURE_FORMATS, PRODUCT_LOOKS } from '../../../config/product-post';
import {
  MAX_STARS,
  QR_PNG_SIZES,
  REVIEW_LAYOUTS,
  REVIEW_LENGTHS,
  REVIEW_LIMITS,
  REVIEW_SOURCES,
} from '../../../config/review-card';
import { firstNameOf } from '../../../lib/review-text';

const id = z.string().min(1).max(64);

const review = {
  /**
   * The words, unchanged: pasted, or of a message as the person saw it. A message is read again, and
   * other words than these are refused.
   */
  text: z.string().max(REVIEW_LIMITS.message, 'This text is too long for a review'),
  inboxMessageId: id.nullable().optional(),
  hidePersonal: z.boolean().default(false),
  shortenTo: z.literal(REVIEW_LENGTHS).nullable().default(null),
  /** Whatever was typed, only the first name gets any further. */
  firstName: z.string().max(200).default('').transform(firstNameOf),
  source: z.enum(REVIEW_SOURCES),
  rating: z.number().int().min(1).max(MAX_STARS).nullable().default(null),
  layout: z.enum(REVIEW_LAYOUTS),
  look: z.enum(PRODUCT_LOOKS),
  language: z.enum(CAPTION_LANGUAGES),
  /** A picture from the client's media library. */
  photoId: id.nullable().default(null),
};

export const reviewPreviewSchema = z.object({ ...review, format: z.enum(PICTURE_FORMATS) });
export type ReviewPreviewBody = z.infer<typeof reviewPreviewSchema>;

const channelIds = z.array(id).max(50).default([]);

export const saveReviewCardSchema = z.object({
  /** One per press of "Save drafts", so a double click or a retry saves once. */
  requestId: z.uuid(),
  ...review,
  consent: z.literal(true, 'Tick that the customer agreed first'),
  consentNote: z
    .string()
    .trim()
    .max(REVIEW_LIMITS.consentNote, 'The note is too long')
    .transform((note) => note || null)
    .nullable()
    .default(null),
  caption: z
    .string()
    .trim()
    .min(1, 'Write a caption first')
    .max(REVIEW_LIMITS.caption, 'The caption is too long'),
  channels: z
    .object({ feed: channelIds, story: channelIds, pin: channelIds })
    .refine(({ feed, story, pin }) => feed.length + story.length + pin.length > 0, {
      message: 'Pick at least one channel',
    }),
  /** When the drafts are planned; left out, the next free posting time. */
  date: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type SaveReviewCardBody = z.infer<typeof saveReviewCardSchema>;

/** Empty takes the link away. */
export const reviewLinkSchema = z.object({ link: z.string().trim().max(2048) });

export const qrQuerySchema = z.object({
  kind: z.enum(['svg', 'png', 'card']),
  size: z.coerce.number().pipe(z.literal(QR_PNG_SIZES)).default(1024),
  language: z.enum(CAPTION_LANGUAGES).default('english'),
});
export type QrQuery = z.infer<typeof qrQuerySchema>;
