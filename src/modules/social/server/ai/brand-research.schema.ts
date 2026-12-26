import 'server-only';
import { z } from 'zod';
import { BRAND_KIT_FIELDS, type BrandKitKey } from '../../config/brand-kit';
import { BRAND_RESEARCH_NOTE_MAX_LENGTH } from '../../config/brand-research';

const WEBSITE_ERROR = 'Enter the website, for example example.com';

export const brandResearchSchema = z.object({
  /** People type "example.com"; https is assumed. */
  website: z
    .string()
    .trim()
    .min(1, WEBSITE_ERROR)
    .max(2048)
    .transform((value) => (/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`))
    .pipe(z.url({ protocol: /^https?$/, error: WEBSITE_ERROR })),
  note: z.string().trim().max(BRAND_RESEARCH_NOTE_MAX_LENGTH).optional(),
});

export type BrandResearchBody = z.infer<typeof brandResearchSchema>;

/** These two come from the `objectives` and `segments` lists instead of `fields`. */
export type ListedField = Exclude<BrandKitKey, 'objective' | 'target_segments'>;
const LISTED_FIELDS = BRAND_KIT_FIELDS.map((field) => field.key).filter(
  (key): key is ListedField => key !== 'objective' && key !== 'target_segments'
) as [ListedField, ...ListedField[]];

/**
 * What the AI answers. Counts and lengths are asked for in the task and cut afterwards: a limit here
 * would throw the whole answer away over one item too many.
 */
export const BrandResearchFormat = z.object({
  fields: z.array(
    z.object({
      field: z.enum(LISTED_FIELDS),
      value: z.string(),
      confidence: z.enum(['high', 'medium', 'low']),
      source: z.string(),
    })
  ),
  objectives: z.array(z.string()),
  segments: z.array(
    z.object({ name: z.string(), who: z.string(), pain: z.string(), message: z.string() })
  ),
});

export type BrandResearchAnswer = z.infer<typeof BrandResearchFormat>;
