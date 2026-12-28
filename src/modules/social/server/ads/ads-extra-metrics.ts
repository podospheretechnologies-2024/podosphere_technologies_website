import type { AdsExtraMetrics } from '../../types/ads';
import { firstActionNumber, PURCHASE_ACTION_TYPES } from './ads-ecommerce';

/** Insight fields for the columns that are off by default. Kept apart: see `withExtraFields`. */
const CLICK_AND_SALE_FIELDS = [
  'cost_per_inline_link_click',
  'outbound_clicks',
  'results',
  'cost_per_result',
  'purchase_roas',
  'action_values',
];
const VIDEO_FIELDS = [
  'video_thruplay_watched_actions',
  'video_p25_watched_actions',
  'video_p50_watched_actions',
  'video_p75_watched_actions',
  'video_p100_watched_actions',
  'video_avg_time_watched_actions',
];
/** Meta gives these for single ads only. */
const RANKING_FIELDS = ['quality_ranking', 'engagement_rate_ranking', 'conversion_rate_ranking'];

export function extraInsightFields(options: { video?: boolean; ranking?: boolean }): string {
  return [
    ...CLICK_AND_SALE_FIELDS,
    ...(options.video === false ? [] : VIDEO_FIELDS),
    ...(options.ranking ? RANKING_FIELDS : []),
  ].join(',');
}

interface ActionLike {
  action_type: string;
  value: string;
}

export interface ExtraInsightRow {
  actions?: ActionLike[];
  action_values?: ActionLike[];
  cost_per_inline_link_click?: string;
  outbound_clicks?: ActionLike[];
  results?: unknown;
  cost_per_result?: unknown;
  purchase_roas?: ActionLike[];
  video_thruplay_watched_actions?: ActionLike[];
  video_p25_watched_actions?: ActionLike[];
  video_p50_watched_actions?: ActionLike[];
  video_p75_watched_actions?: ActionLike[];
  video_p100_watched_actions?: ActionLike[];
  video_avg_time_watched_actions?: ActionLike[];
  quality_ranking?: string;
  engagement_rate_ranking?: string;
  conversion_rate_ranking?: string;
}

function toNumber(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const number = value === '' ? NaN : Number(value);
  return Number.isFinite(number) ? number : null;
}

const firstValue = (list: ActionLike[] | undefined) => toNumber(list?.[0]?.value);

const GOAL_LABELS: Record<string, string> = {
  lead: 'Leads',
  'onsite_conversion.lead_grouped': 'Leads',
  'offsite_conversion.fb_pixel_lead': 'Leads',
  link_click: 'Link clicks',
  landing_page_view: 'Landing page views',
  omni_landing_page_view: 'Landing page views',
  purchase: 'Purchases',
  omni_purchase: 'Purchases',
  'offsite_conversion.fb_pixel_purchase': 'Purchases',
  'onsite_conversion.messaging_conversation_started_7d': 'Conversations',
  post_engagement: 'Post engagements',
  video_view: 'Video views',
  reach: 'Reach',
  impressions: 'Impressions',
};

/** "actions:lead" -> "Leads"; a goal without a name here gets its own words. */
function goalLabel(indicator: unknown): string | null {
  if (typeof indicator !== 'string' || !indicator) return null;
  const goal = indicator.slice(indicator.indexOf(':') + 1);
  const words = goal.split('.').pop()!.replace(/_/g, ' ').trim();
  return GOAL_LABELS[goal] ?? (words ? words[0].toUpperCase() + words.slice(1) : null);
}

/**
 * `results` and `cost_per_result` are lists of { indicator, values: [{ value }] }. The docs show
 * no example, so any other shape is read as "not sent".
 */
function goalValue(field: unknown): { label: string | null; value: number | null } {
  const entry = Array.isArray(field) ? field[0] : field;
  if (!entry || typeof entry !== 'object') return { label: null, value: null };
  const { indicator, values, value } = entry as Record<string, unknown>;
  const first = Array.isArray(values) ? (values[0] as { value?: unknown } | undefined) : undefined;
  return { label: goalLabel(indicator), value: toNumber(first?.value ?? value) };
}

const RANKING_LABELS: Record<string, string> = {
  ABOVE_AVERAGE: 'Above average',
  AVERAGE: 'Average',
  BELOW_AVERAGE_35: 'Below average (lowest 35%)',
  BELOW_AVERAGE_20: 'Below average (lowest 20%)',
  BELOW_AVERAGE_10: 'Below average (lowest 10%)',
};

const ranking = (value: string | undefined) => (value ? (RANKING_LABELS[value] ?? null) : null);

export function toExtraMetrics(row: ExtraInsightRow): AdsExtraMetrics {
  const goal = goalValue(row.results);
  // Meta leaves `actions` out when nothing happened, so these counts are 0 and not unknown.
  const count = (...types: string[]) => firstActionNumber(row.actions, types);
  return {
    costPerLinkClick: toNumber(row.cost_per_inline_link_click),
    outboundClicks: firstValue(row.outbound_clicks),
    goalResults: goal.value,
    goalLabel: goal.label,
    costPerGoalResult: goalValue(row.cost_per_result).value,
    purchases: count(...PURCHASE_ACTION_TYPES),
    purchaseValue: row.action_values
      ? firstActionNumber(row.action_values, PURCHASE_ACTION_TYPES)
      : null,
    roas: firstValue(row.purchase_roas),
    conversationsStarted: count('onsite_conversion.messaging_conversation_started_7d'),
    landingPageViews: count('landing_page_view', 'omni_landing_page_view'),
    thruPlays: firstValue(row.video_thruplay_watched_actions),
    video25: firstValue(row.video_p25_watched_actions),
    video50: firstValue(row.video_p50_watched_actions),
    video75: firstValue(row.video_p75_watched_actions),
    video100: firstValue(row.video_p100_watched_actions),
    // The docs name no unit; Ads Manager shows the same number as seconds.
    videoAverageSeconds: firstValue(row.video_avg_time_watched_actions),
    qualityRanking: ranking(row.quality_ranking),
    engagementRanking: ranking(row.engagement_rate_ranking),
    conversionRanking: ranking(row.conversion_rate_ranking),
  };
}
