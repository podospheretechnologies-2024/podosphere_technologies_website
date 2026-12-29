import 'server-only';
import { z } from 'zod';
import { adsConfirmedSchema, adsEntityIdSchema } from '../ads/ads.schema';

export const googleAdsCustomerIdSchema = z
  .string()
  .regex(/^\d{10}$/, 'Invalid Google Ads customer id');

/** Admin: assign (or clear) the Podo client an account belongs to. */
export const googleAdsAssignBodySchema = z.object({
  clientId: z.string().min(1).max(64).nullable(),
});

/** The tables that are read only when their tab is opened. */
export const googleAdsReportViewSchema = z.enum([
  'search_terms',
  'keywords',
  'devices',
  'places',
  'hours',
  'ages',
  'genders',
  'campaigns',
  'conversions',
  'recommendations',
  'leads',
]);

export const googleAdsStatusBodySchema = z.object({
  kind: z.enum(['campaign', 'ad_group', 'ad']),
  id: adsEntityIdSchema,
  status: z.enum(['ACTIVE', 'PAUSED']),
  confirm: adsConfirmedSchema,
});

/** Amounts are in the currency people read (rupees); the service checks the decimals. */
export const googleAdsBudgetBodySchema = z.object({
  id: adsEntityIdSchema,
  amount: z.number('Enter an amount'),
  expectedCurrent: z.number('Enter an amount'),
  confirm: adsConfirmedSchema,
});

/** 80 characters and 10 words is what Google takes for one keyword. */
export const googleAdsExcludeBodySchema = z.object({
  level: z.enum(['campaign', 'ad_group']),
  id: adsEntityIdSchema,
  term: z
    .string()
    .trim()
    .min(1, 'Enter a search term')
    .max(80, 'Google takes at most 80 characters')
    .refine(
      (term) => term.split(/\s+/).length <= 10,
      'Google takes at most 10 words. Exclude a shorter part in Google Ads.'
    ),
  matchType: z.enum(['EXACT', 'PHRASE']).default('EXACT'),
  confirm: adsConfirmedSchema,
});
