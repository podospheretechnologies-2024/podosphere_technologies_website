import { z } from 'zod';
import { SHORT_LINK_URL_MAX_LENGTH } from '../../config/short-links';
import { normalizeCode } from './post-sales.match';

export const POST_SALES_DAYS = [30, 60, 90] as const;

const id = z.string().min(1).max(191);

export const postSalesQuerySchema = z.object({
  days: z.coerce
    .number()
    .refine(
      (days) => (POST_SALES_DAYS as readonly number[]).includes(days),
      'Pick 30, 60 or 90 days'
    )
    .default(30),
});

export const postLinkSchema = z.object({
  postGroup: id,
  integrationId: id.optional(),
  kind: z.enum(['bio', 'dm']),
  /** Page of the store; empty = its home page. */
  targetUrl: z
    .url({ protocol: /^https?$/, error: 'The page must start with https://' })
    .max(SHORT_LINK_URL_MAX_LENGTH, 'The address is too long')
    .optional(),
});

export const postCodeSchema = z.object({
  postGroup: id,
  code: z
    .string()
    .transform(normalizeCode)
    .pipe(
      z
        .string()
        .min(2, 'Enter the coupon code')
        .max(64, 'The code can be at most 64 characters')
        .regex(/^\S+$/, 'A coupon code has no spaces in it')
    ),
});

export const postSalesSettingsSchema = z.object({ postLinkTracking: z.boolean() });

export type PostLinkBody = z.infer<typeof postLinkSchema>;
