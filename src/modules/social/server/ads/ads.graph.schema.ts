import { z } from 'zod';

/** Meta often returns money/metric fields as strings; accept numbers too. */
const graphString = z.union([z.string(), z.number()]).transform(String);

const optionalGraphString = graphString.optional().catch(undefined);
const optionalText = z.string().optional().catch(undefined);
/** Only an object; its inside is read with care where it is used. */
const optionalObject = z.record(z.string(), z.unknown()).optional().catch(undefined);

export const adCampaignNodeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().optional().catch(undefined),
    effective_status: z.string().optional().catch(undefined),
    objective: z.string().optional().catch(undefined),
    daily_budget: optionalGraphString,
    lifetime_budget: optionalGraphString,
    start_time: optionalText,
    stop_time: optionalText,
    bid_strategy: optionalText,
  })
  .passthrough();

export const adSetNodeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().optional().catch(undefined),
    effective_status: z.string().optional().catch(undefined),
    campaign_id: z.string().optional().catch(undefined),
    daily_budget: optionalGraphString,
    lifetime_budget: optionalGraphString,
    start_time: optionalText,
    end_time: optionalText,
    bid_strategy: optionalText,
    attribution_spec: z.array(z.record(z.string(), z.unknown())).optional().catch(undefined),
    targeting: optionalObject,
    learning_stage_info: z
      .object({
        /** LEARNING | SUCCESS | FAIL */
        status: z.string().optional().catch(undefined),
        /** Unix seconds of the last edit that restarted learning. */
        last_sig_edit_ts: optionalGraphString,
      })
      .optional()
      .catch(undefined),
  })
  .passthrough();

export const adNodeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().optional().catch(undefined),
    effective_status: z.string().optional().catch(undefined),
    adset_id: z.string().optional().catch(undefined),
    campaign_id: z.string().optional().catch(undefined),
    creative: optionalObject,
  })
  .passthrough();

const adInsightActionSchema = z
  .object({
    action_type: z.string().catch(''),
    value: graphString.catch('0'),
  })
  .passthrough();

const optionalActions = z.array(adInsightActionSchema).optional().catch(undefined);

export const adInsightRowSchema = z
  .object({
    campaign_id: z.string().optional().catch(undefined),
    adset_id: z.string().optional().catch(undefined),
    ad_id: z.string().optional().catch(undefined),
    date_start: z.string().optional().catch(undefined),
    spend: optionalGraphString,
    impressions: optionalGraphString,
    reach: optionalGraphString,
    clicks: optionalGraphString,
    cpc: optionalGraphString,
    ctr: optionalGraphString,
    frequency: optionalGraphString,
    actions: optionalActions,
    action_values: optionalActions,
    inline_link_clicks: optionalGraphString,
    outbound_clicks: optionalActions,
    video_thruplay_watched_actions: optionalActions,
    video_p25_watched_actions: optionalActions,
    video_p50_watched_actions: optionalActions,
    video_p75_watched_actions: optionalActions,
    video_p100_watched_actions: optionalActions,
  })
  .passthrough();

export type AdCampaignNode = z.infer<typeof adCampaignNodeSchema>;
export type AdSetNode = z.infer<typeof adSetNodeSchema>;
export type AdNode = z.infer<typeof adNodeSchema>;
export type AdInsightRow = z.infer<typeof adInsightRowSchema>;
