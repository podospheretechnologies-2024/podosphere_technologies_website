import 'server-only';
import { z } from 'zod';
import {
  ADS_DATE_PRESETS,
  ADS_DEFAULT_DATE_PRESET,
  ADS_LEAD_BUTTONS,
  type AdsDatePreset,
  type AdsLeadButton,
} from '../../config/ads';

const presets = ADS_DATE_PRESETS.map((preset) => preset.value) as [string, ...string[]];
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date');

export const adAccountIdSchema = z.string().regex(/^act_\d+$/, 'Invalid ad account id');

/** Admin/agency: set or rotate the Meta token for one ad account. */
export const adAccountTokenBodySchema = z.object({
  accessToken: z.string().min(20).max(4096),
});

export const adsEntityKindSchema = z.enum(['ad', 'campaign', 'adset']);
/** Digits only: an id becomes part of a Graph path. */
export const adsEntityIdSchema = z.string().regex(/^\d{1,32}$/, 'Invalid id');
export const adsEntityStatusSchema = z.enum(['ACTIVE', 'PAUSED']);
/**
 * A change in Meta or Google only runs when the person said yes to it on screen. A call without this (an old
 * open page, a script) changes nothing.
 */
export const adsConfirmedSchema = z.literal(
  true,
  'Confirm this change first. Reload the page if you see no question.'
);
export const adsReportBreakdownSchema = z.enum([
  'none',
  'age',
  'gender',
  'age_gender',
  'country',
  'region',
  'hour',
  'placement',
  'device',
  'device_platform',
]);
export const adsReportLevelSchema = z.enum(['campaign', 'adset', 'ad']);

export const adsEntityStatusBodySchema = z.object({
  kind: adsEntityKindSchema,
  ids: z.array(adsEntityIdSchema).min(1).max(50),
  status: adsEntityStatusSchema,
  confirm: adsConfirmedSchema,
});

/** Amounts are in the currency people read (rupees); the service checks the decimals. */
const budgetAmount = z.number('Enter an amount');
const adsName = z.string().trim().min(1, 'Enter a name').max(200, 'The name is too long');
/** Made once per dialog, so a double click or a retry creates nothing twice. */
const requestId = z.uuid('Invalid request id');

export const adsBudgetBodySchema = z.object({
  kind: z.enum(['campaign', 'adset']),
  id: adsEntityIdSchema,
  amount: budgetAmount,
  expectedCurrent: budgetAmount,
  confirm: adsConfirmedSchema,
});

export const adsRenameBodySchema = z.object({
  kind: adsEntityKindSchema,
  id: adsEntityIdSchema,
  name: adsName,
  confirm: adsConfirmedSchema,
});

export const adsDuplicateBodySchema = z.object({
  kind: adsEntityKindSchema,
  id: adsEntityIdSchema,
  requestId,
  confirm: adsConfirmedSchema,
});

const leadButtons = ADS_LEAD_BUTTONS.map((button) => button.value) as [
  AdsLeadButton,
  ...AdsLeadButton[],
];

export const adsLeadCampaignBodySchema = z
  .object({
    requestId,
    pageId: adsEntityIdSchema,
    formId: adsEntityIdSchema,
    name: adsName,
    dailyBudget: budgetAmount,
    countries: z
      .array(z.string().regex(/^[A-Z]{2}$/, 'Invalid country'))
      .min(1, 'Choose a country')
      .max(10),
    ageMin: z.number().int().min(18, 'The youngest age is 18').max(65),
    ageMax: z.number().int().min(18).max(65, 'The oldest age is 65'),
    message: z.string().trim().min(1, 'Enter the text of the ad').max(2000),
    headline: z.string().trim().min(1, 'Enter a headline').max(255),
    mediaId: z.string().min(1, 'Choose a picture').max(64),
    button: z.enum(leadButtons),
    // The campaign is declared to Meta without a special ad category, so a person has to say so.
    notSpecialCategory: z.literal(true, {
      message: 'Confirm that this ad is not about housing, jobs, finance or politics',
    }),
    confirm: adsConfirmedSchema,
  })
  .refine((value) => value.ageMin <= value.ageMax, {
    message: 'The youngest age is above the oldest age',
    path: ['ageMin'],
  });

export type AdsLeadCampaignBody = z.infer<typeof adsLeadCampaignBodySchema>;

export const adsReportExtrasSchema = z.object({
  level: adsReportLevelSchema.default('campaign'),
  breakdown: adsReportBreakdownSchema.default('none'),
  compare: z
    .enum(['1', 'true', '0', 'false'])
    .optional()
    .transform((value) => value === '1' || value === 'true'),
});

/** F14: generate draft ad creatives from brand kit (+ optional ad set context). Never publishes. */
export const adsCreativeHelperBodySchema = z.object({
  adAccountId: adAccountIdSchema,
  adSetId: z.string().min(1).max(64).optional(),
  adSetName: z.string().trim().max(512).optional(),
  campaignName: z.string().trim().max(512).optional(),
  objective: z.string().trim().max(120).optional(),
  /** Extra brief (offer, CTA, landing angle). Wrapped in <input> for Claude. */
  brief: z.string().trim().max(2000).optional(),
  /** When true (default), also return an F1-style image prompt. */
  includeImagePrompt: z.boolean().default(true),
});

export type AdsCreativeHelperBody = z.infer<typeof adsCreativeHelperBodySchema>;

export type AdsOverviewDateQuery =
  { mode: 'preset'; datePreset: AdsDatePreset } | { mode: 'range'; since: string; until: string };

export const adsOverviewQuerySchema = z
  .object({
    datePreset: z.enum(presets).optional(),
    since: dateString.optional(),
    until: dateString.optional(),
  })
  .superRefine((value, ctx) => {
    if (Boolean(value.since) !== Boolean(value.until)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Both since and until are required for a custom date range',
        path: value.since ? ['until'] : ['since'],
      });
    }
    if (value.since && value.until && value.since > value.until) {
      ctx.addIssue({
        code: 'custom',
        message: 'since must be on or before until',
        path: ['since'],
      });
    }
  })
  .transform((value): AdsOverviewDateQuery => {
    if (value.since && value.until) {
      return { mode: 'range', since: value.since, until: value.until };
    }
    return {
      mode: 'preset',
      datePreset: (value.datePreset ?? ADS_DEFAULT_DATE_PRESET) as AdsDatePreset,
    };
  });
