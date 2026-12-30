import { ADS_LEAD_ACTION_TYPES, fromMetaMinorUnits } from '../../config/ads';
import type {
  AdsAdItem,
  AdsAdSetTargeting,
  AdsCampaignItem,
  AdsHistoryPoint,
  AdsLiveAd,
  AdsTotals,
} from '../../types/ads';
import type { ExtraInsightRow } from './ads-extra-metrics';

/*
 * Meta's answers and how the Ads page reads them. No calls and no database here: the sync, the
 * reports and the comparison with the old live page all use these.
 */

export interface GraphAction {
  action_type: string;
  value: string;
}

export interface GraphInsight extends ExtraInsightRow {
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  date_start?: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  clicks?: string;
  ctr?: string;
  cpc?: string;
  cpm?: string;
  frequency?: string;
  inline_link_clicks?: string;
  age?: string;
  gender?: string;
  country?: string;
  publisher_platform?: string;
  platform_position?: string;
  impression_device?: string;
  region?: string;
  device_platform?: string;
  hourly_stats_aggregated_by_advertiser_time_zone?: string;
  actions?: GraphAction[];
}

export interface GraphCampaign {
  id: string;
  name: string;
  effective_status: string;
  objective: string;
  daily_budget?: string;
  lifetime_budget?: string;
  start_time?: string;
  stop_time?: string;
  bid_strategy?: string;
}

export interface GraphTargetingInterest {
  id?: string;
  name?: string;
}

export interface GraphTargeting {
  age_min?: number;
  age_max?: number;
  geo_locations?: {
    countries?: string[];
    country_groups?: string[];
    regions?: { key?: string; name?: string }[];
    cities?: { key?: string; name?: string }[];
    zips?: { key?: string; name?: string }[];
    location_types?: string[];
  };
  flexible_spec?: {
    interests?: GraphTargetingInterest[];
    behaviors?: GraphTargetingInterest[];
  }[];
  interests?: GraphTargetingInterest[];
  behaviors?: GraphTargetingInterest[];
}

export interface GraphAdSet {
  id: string;
  name: string;
  effective_status: string;
  campaign_id?: string;
  campaign?: { id: string; name: string };
  targeting?: GraphTargeting;
  start_time?: string;
  end_time?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  bid_strategy?: string;
  attribution_spec?: { event_type?: string; window_days?: number }[];
}

export interface GraphRecommendation {
  object_ids?: string[];
  recommendation_type?: string;
}

export interface GraphLinkData {
  message?: string;
  name?: string;
  description?: string;
  caption?: string;
  link?: string;
  image_hash?: string;
  picture?: string;
}

export interface GraphVideoData {
  title?: string;
  message?: string;
  link_description?: string;
  image_url?: string;
}

export interface GraphObjectStorySpec {
  page_id?: string;
  link_data?: GraphLinkData;
  video_data?: GraphVideoData;
  photo_data?: { caption?: string; url?: string };
}

export interface GraphAssetFeedSpec {
  bodies?: { text?: string }[];
  titles?: { text?: string }[];
  descriptions?: { text?: string }[];
  images?: { hash?: string; url?: string }[];
  videos?: { video_id?: string; thumbnail_url?: string }[];
}

export interface GraphAdCreative {
  id?: string;
  name?: string;
  title?: string;
  body?: string;
  thumbnail_url?: string;
  image_url?: string;
  object_story_spec?: GraphObjectStorySpec;
  asset_feed_spec?: GraphAssetFeedSpec;
}

export interface GraphAd {
  id: string;
  name: string;
  effective_status: string;
  campaign_id?: string;
  adset_id?: string;
  campaign?: { id: string; name: string };
  adset?: { id: string; name: string };
  creative?: GraphAdCreative;
}

export interface GraphCustomAudience {
  id: string;
  name?: string;
  subtype?: string;
  approximate_count_lower_bound?: string;
  approximate_count_upper_bound?: string;
  operation_status?: { code?: number; description?: string };
  delivery_status?: { code?: number; description?: string };
  time_created?: string;
  time_updated?: string;
}

export interface GraphBusiness {
  id: string;
  name?: string;
}

export interface GraphCatalog {
  id: string;
  name?: string;
  vertical?: string;
  product_count?: number;
  feed_count?: number;
}

export interface GraphProductSet {
  id: string;
  name?: string;
  product_count?: number;
}

export interface GraphLead {
  id: string;
  created_time?: string;
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  form_id?: string;
  field_data?: { name: string; values: string[] }[];
}

export const num = (value: string | number | undefined) =>
  value === undefined || value === '' ? 0 : Number(value);

export function actionValue(actions: GraphAction[] | undefined, types: readonly string[]): number {
  if (!actions) return 0;
  for (const type of types) {
    const match = actions.find((action) => action.action_type === type);
    if (match) return num(match.value);
  }
  return 0;
}

export function leadsOf(actions: GraphAction[] | undefined): number {
  return actionValue(actions, ADS_LEAD_ACTION_TYPES);
}

export function landingPageViewsOf(actions: GraphAction[] | undefined): number {
  return actionValue(actions, ['landing_page_view', 'omni_landing_page_view']);
}

export function formatBidStrategy(raw: string | undefined): string | null {
  if (!raw) return null;
  const labels: Record<string, string> = {
    LOWEST_COST_WITHOUT_CAP: 'Highest volume',
    LOWEST_COST_WITH_BID_CAP: 'Bid cap',
    COST_CAP: 'Cost cap',
    LOWEST_COST_WITH_MIN_ROAS: 'Minimum ROAS',
    LOWEST_COST_WITH_MIN_ROAS_GOAL: 'Minimum ROAS',
  };
  return (
    labels[raw] ??
    raw
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/^\w/, (c) => c.toUpperCase())
  );
}

export function formatAttribution(spec: GraphAdSet['attribution_spec']): string | null {
  if (!spec?.length) return null;
  const parts = spec
    .map((item) => {
      const days = item.window_days;
      if (!days) return null;
      if (item.event_type === 'CLICK_THROUGH') return `${days}-day click`;
      if (item.event_type === 'VIEW_THROUGH' || item.event_type === 'ENGAGED_VIDEO_VIEW') {
        return `${days}-day view`;
      }
      return `${days}-day`;
    })
    .filter((part): part is string => Boolean(part));
  if (parts.length === 0) return null;
  return parts.join(' or ');
}

export function formatEnds(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = iso.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

export function recommendationCounts(rows: GraphRecommendation[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const id of row.object_ids ?? []) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

export function insightExtras(row: GraphInsight | undefined) {
  const linkClicks = row?.inline_link_clicks ? num(row.inline_link_clicks) : null;
  return {
    reach: row?.reach != null ? num(row.reach) : null,
    frequency: row?.frequency != null ? num(row.frequency) : null,
    cpm: row?.cpm != null ? num(row.cpm) : null,
    linkClicks,
  };
}

/** "14:00:00 - 14:59:59" -> "14:00 to 14:59". */
export function hourLabel(row: GraphInsight): string | null {
  const hour = row.hourly_stats_aggregated_by_advertiser_time_zone;
  return hour ? hour.replace(/(\d{2}:\d{2}):\d{2}/g, '$1').replace(' - ', ' to ') : null;
}

export function breakdownLabel(row: GraphInsight): string {
  return (
    [
      row.age,
      row.gender,
      row.country,
      row.publisher_platform,
      row.platform_position,
      row.impression_device,
      row.region,
      hourLabel(row),
      row.device_platform,
    ]
      .filter(Boolean)
      .join(' · ') || 'All'
  );
}

export function toHistoryPoint(row: GraphInsight): AdsHistoryPoint {
  const totals = toTotals(row);
  return {
    date: row.date_start ?? '',
    spend: totals.spend,
    impressions: totals.impressions,
    clicks: totals.clicks,
    ctr: totals.ctr,
    cpc: totals.cpc,
    leads: totals.leads,
  };
}

export function adItemToLiveAd(ad: AdsAdItem): AdsLiveAd {
  return {
    id: ad.id,
    name: ad.name,
    status: ad.status,
    campaignId: ad.campaignId,
    campaignName: ad.campaignName,
    adsetId: ad.adsetId,
    adsetName: ad.adsetName,
    thumbnailUrl: ad.thumbnailUrl,
    headline: ad.headline,
    body: ad.primaryText,
    spend: ad.spend,
    impressions: ad.impressions,
    clicks: ad.clicks,
    ctr: ad.ctr,
    leads: ad.leads,
    costPerLead: ad.costPerLead,
  };
}

export function toTotals(row: GraphInsight | undefined): AdsTotals {
  const spend = num(row?.spend);
  const leads = leadsOf(row?.actions);
  return {
    spend,
    impressions: num(row?.impressions),
    reach: num(row?.reach),
    clicks: num(row?.clicks),
    ctr: num(row?.ctr),
    cpc: num(row?.cpc),
    leads,
    costPerLead: leads ? spend / leads : null,
  };
}

/** Campaigns and ad sets hold a budget in the same two fields. */
export function budgetOf(
  entity: Pick<GraphCampaign, 'daily_budget' | 'lifetime_budget'>,
  currency: string
): Pick<AdsCampaignItem, 'budgetLabel' | 'budgetAmount' | 'budgetType'> {
  const daily = fromMetaMinorUnits(num(entity.daily_budget), currency);
  const lifetime = fromMetaMinorUnits(num(entity.lifetime_budget), currency);
  const format = (value: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);

  if (daily > 0) {
    return { budgetAmount: daily, budgetType: 'daily', budgetLabel: `${format(daily)} Daily` };
  }
  if (lifetime > 0) {
    return {
      budgetAmount: lifetime,
      budgetType: 'lifetime',
      budgetLabel: `${format(lifetime)} Lifetime`,
    };
  }
  return { budgetAmount: null, budgetType: null, budgetLabel: null };
}

export function uniqueNames(entries: GraphTargetingInterest[] | undefined): string[] {
  if (!entries) return [];
  const names = entries
    .map((entry) => entry.name?.trim())
    .filter((name): name is string => Boolean(name));
  return [...new Set(names)];
}

export function parseTargeting(targeting: GraphTargeting | undefined): AdsAdSetTargeting {
  if (!targeting) {
    return { ageMin: null, ageMax: null, locations: [], interests: [], behaviors: [] };
  }

  const locations: string[] = [];
  const geo = targeting.geo_locations;
  if (geo?.countries?.length) locations.push(...geo.countries);
  if (geo?.country_groups?.length) locations.push(...geo.country_groups);
  if (geo?.regions) {
    locations.push(
      ...geo.regions.map((region) => region.name).filter((name): name is string => Boolean(name))
    );
  }
  if (geo?.cities) {
    locations.push(
      ...geo.cities.map((city) => city.name).filter((name): name is string => Boolean(name))
    );
  }
  if (geo?.zips) {
    locations.push(
      ...geo.zips.map((zip) => zip.name ?? zip.key).filter((name): name is string => Boolean(name))
    );
  }

  const interests = [
    ...uniqueNames(targeting.interests),
    ...(targeting.flexible_spec ?? []).flatMap((spec) => uniqueNames(spec.interests)),
  ];
  const behaviors = [
    ...uniqueNames(targeting.behaviors),
    ...(targeting.flexible_spec ?? []).flatMap((spec) => uniqueNames(spec.behaviors)),
  ];

  return {
    ageMin: targeting.age_min ?? null,
    ageMax: targeting.age_max ?? null,
    locations: [...new Set(locations)],
    interests: [...new Set(interests)],
    behaviors: [...new Set(behaviors)],
  };
}

export function creativeFields(creative: GraphAdCreative | undefined): {
  thumbnailUrl: string | null;
  primaryText: string | null;
  headline: string | null;
  description: string | null;
} {
  if (!creative) {
    return { thumbnailUrl: null, primaryText: null, headline: null, description: null };
  }
  const link = creative.object_story_spec?.link_data;
  const video = creative.object_story_spec?.video_data;
  const photo = creative.object_story_spec?.photo_data;
  const feed = creative.asset_feed_spec;

  const primaryText =
    creative.body ??
    link?.message ??
    video?.message ??
    photo?.caption ??
    feed?.bodies?.[0]?.text ??
    null;
  const headline =
    creative.title ??
    link?.name ??
    video?.title ??
    feed?.titles?.[0]?.text ??
    creative.name ??
    null;
  const description =
    link?.description ??
    video?.link_description ??
    link?.caption ??
    feed?.descriptions?.[0]?.text ??
    null;
  const thumbnailUrl =
    creative.thumbnail_url ??
    creative.image_url ??
    link?.picture ??
    video?.image_url ??
    photo?.url ??
    feed?.images?.[0]?.url ??
    feed?.videos?.[0]?.thumbnail_url ??
    null;

  return { thumbnailUrl, primaryText, headline, description };
}
