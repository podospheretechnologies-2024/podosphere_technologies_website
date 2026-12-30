import type { AdsDatePreset } from '../config/ads';

/** Pages show numbers of our database; this says how old they are. */
export interface SavedInfo {
  /** When Meta or Google was asked for these numbers (ISO); null = not asked yet. */
  readAt: string | null;
  /** They are being read again right now: look once more in a few seconds. */
  refreshing: boolean;
  /** One plain line for the person, e.g. why a refresh did not happen. */
  notice: string | null;
  /** The last read failed because the token is dead: somebody has to act, so the line is red. */
  tokenDead?: boolean;
}

export interface AdAccountItem {
  /** Graph id, e.g. "act_623028240126874". */
  id: string;
  name: string;
  currency: string;
  /** 1 = active; anything else is disabled, unsettled, closed, … */
  status: number;
  amountSpent: number;
  /** True when an encrypted per-account Meta token is stored (never expose the token). */
  hasToken: boolean;
  /** True when Graph rejected the stored token; agency must set a new one. */
  refreshNeeded: boolean;
}

export interface AdsTotals {
  spend: number;
  impressions: number;
  /** Null when it is not known for exactly these days: reach can't be added up. */
  reach: number | null;
  clicks: number;
  /** Percent, e.g. 0.52 means 0.52%. */
  ctr: number;
  cpc: number;
  leads: number;
  costPerLead: number | null;
}

export interface AdsDailyPoint {
  date: string;
  spend: number;
  clicks: number;
}

/** Meta's comparison of an ad with other ads for the same people; null when Meta has none yet. */
export type AdsRanking = string | null;

/**
 * The columns that are off by default. A value Meta did not send is null, never 0: the page shows
 * a dash for it.
 */
export interface AdsExtraMetrics {
  costPerLinkClick: number | null;
  outboundClicks: number | null;
  /** Meta's own count for the goal of the campaign (leads, purchases, conversations, …). */
  goalResults: number | null;
  goalLabel: string | null;
  costPerGoalResult: number | null;
  purchases: number | null;
  purchaseValue: number | null;
  roas: number | null;
  conversationsStarted: number | null;
  landingPageViews: number | null;
  thruPlays: number | null;
  video25: number | null;
  video50: number | null;
  video75: number | null;
  video100: number | null;
  /** Seconds. */
  videoAverageSeconds: number | null;
  qualityRanking: AdsRanking;
  engagementRanking: AdsRanking;
  conversionRanking: AdsRanking;
}

export interface AdsCampaignItem {
  id: string;
  name: string;
  /** Effective status from Meta, e.g. ACTIVE, PAUSED, CAMPAIGN_PAUSED, WITH_ISSUES. */
  status: string;
  objective: string;
  /** Human-readable budget, e.g. "₹300.00 Daily" or null when set on ad sets. */
  budgetLabel: string | null;
  budgetAmount: number | null;
  budgetType: 'daily' | 'lifetime' | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number;
  leads: number;
  costPerLead: number | null;
  landingPageViews: number;
  reach: number | null;
  frequency: number | null;
  cpm: number | null;
  linkClicks: number | null;
  startsAt: string | null;
  endsAt: string | null;
  attributionLabel: string | null;
  bidStrategyLabel: string | null;
  recommendations: number;
  /** Null without delivery in the chosen dates; missing for Google Ads. */
  extra?: AdsExtraMetrics | null;
}

export interface AdsAdSetTargeting {
  ageMin: number | null;
  ageMax: number | null;
  locations: string[];
  interests: string[];
  behaviors: string[];
}

export interface AdsAdSetItem {
  id: string;
  name: string;
  status: string;
  campaignId: string | null;
  campaignName: string | null;
  /** The ad set's own budget; null when the campaign holds it. */
  budgetLabel?: string | null;
  budgetAmount?: number | null;
  budgetType?: 'daily' | 'lifetime' | null;
  targeting: AdsAdSetTargeting;
  spend: number;
  impressions: number | null;
  clicks: number | null;
  reach: number | null;
  frequency: number | null;
  cpm: number | null;
  ctr: number | null;
  cpc: number | null;
  linkClicks: number | null;
  leads: number;
  costPerLead: number | null;
  startsAt: string | null;
  endsAt: string | null;
  attributionLabel: string | null;
  bidStrategyLabel: string | null;
  recommendations: number;
  /** Null without delivery in the chosen dates; missing for Google Ads. */
  extra?: AdsExtraMetrics | null;
}

export interface AdsAdItem {
  id: string;
  name: string;
  status: string;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  thumbnailUrl: string | null;
  /** Primary text / body copy. */
  primaryText: string | null;
  headline: string | null;
  description: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number;
  leads: number;
  costPerLead: number | null;
  reach: number | null;
  frequency: number | null;
  cpm: number | null;
  linkClicks: number | null;
  startsAt: string | null;
  endsAt: string | null;
  attributionLabel: string | null;
  bidStrategyLabel: string | null;
  recommendations: number;
  /** Null without delivery in the chosen dates; missing for Google Ads. */
  extra?: AdsExtraMetrics | null;
}

export const ADS_REPORT_BREAKDOWNS = [
  { value: 'none', label: 'No breakdown', graph: [] as const },
  { value: 'age', label: 'Age', graph: ['age'] as const },
  { value: 'gender', label: 'Gender', graph: ['gender'] as const },
  { value: 'age_gender', label: 'Age and gender', graph: ['age', 'gender'] as const },
  { value: 'country', label: 'Country', graph: ['country'] as const },
  { value: 'region', label: 'Region', graph: ['region'] as const },
  {
    value: 'hour',
    label: 'Hour of the day',
    graph: ['hourly_stats_aggregated_by_advertiser_time_zone'] as const,
  },
  {
    value: 'placement',
    label: 'Placement',
    graph: ['publisher_platform', 'platform_position'] as const,
  },
  { value: 'device', label: 'Device', graph: ['impression_device'] as const },
  { value: 'device_platform', label: 'Mobile or desktop', graph: ['device_platform'] as const },
] as const;

export type AdsReportBreakdown = (typeof ADS_REPORT_BREAKDOWNS)[number]['value'];
export type AdsReportLevel = 'campaign' | 'adset' | 'ad';

export interface AdsReportRow {
  entityId: string;
  entityName: string;
  breakdownLabel: string;
  age: string | null;
  gender: string | null;
  country: string | null;
  publisherPlatform: string | null;
  platformPosition: string | null;
  device: string | null;
  region: string | null;
  hour: string | null;
  spend: number;
  impressions: number;
  /** Null by hour: Meta counts no reach per hour. */
  reach: number | null;
  clicks: number;
  leads: number;
  ctr: number;
  cpc: number;
  extra: AdsExtraMetrics;
  previous: {
    spend: number;
    impressions: number;
    clicks: number;
    leads: number;
  } | null;
}

export interface AdsReportResult extends SavedInfo {
  level: AdsReportLevel;
  breakdown: AdsReportBreakdown;
  since: string;
  until: string;
  datePreset: string | null;
  compareSince: string | null;
  compareUntil: string | null;
  rows: AdsReportRow[];
  /** None of these days is saved yet, so there are no numbers to show, also not 0. */
  notSaved?: boolean;
}

export type AdsEntityKind = 'ad' | 'campaign' | 'adset' | 'lead';

export interface AdsHistoryPoint {
  date: string;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number;
  leads: number;
}

export interface AdsEntityHistory extends SavedInfo {
  kind: Exclude<AdsEntityKind, 'lead'>;
  id: string;
  /** Not real when `notSaved`. */
  totals: AdsTotals;
  history: AdsHistoryPoint[];
  /** None of these days is saved yet. */
  notSaved?: boolean;
}

/** A currently serving ad (effective_status ACTIVE). */
export interface AdsLiveAd {
  id: string;
  name: string;
  status: string;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  thumbnailUrl: string | null;
  headline: string | null;
  body: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  leads: number;
  costPerLead: number | null;
}

export interface AdsLeadItem {
  id: string;
  createdTime: string;
  adId: string | null;
  adName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  formId: string | null;
  /** Flattened lead form answers, e.g. "email: a@b.com". */
  fields: { name: string; values: string[] }[];
}

export interface AdsAudienceItem {
  id: string;
  name: string;
  subtype: string;
  sizeLower: number | null;
  sizeUpper: number | null;
  operationStatus: string | null;
  deliveryStatus: string | null;
  createdTime: string | null;
  updatedTime: string | null;
}

export interface AdsProductSetItem {
  id: string;
  name: string;
  productCount: number | null;
}

export interface AdsAudiencesResult extends SavedInfo {
  audiences: AdsAudienceItem[];
}

export interface AdsCatalogItem {
  id: string;
  name: string;
  vertical: string | null;
  productCount: number | null;
  feedCount: number | null;
  productSets: AdsProductSetItem[];
}

export interface AdsCatalogsResult extends SavedInfo {
  businessId: string | null;
  businessName: string | null;
  catalogs: AdsCatalogItem[];
}

export interface AdsOverview extends SavedInfo {
  account: AdAccountItem;
  /** Present when the request named a preset such as "30 days". */
  datePreset: AdsDatePreset | null;
  /** First and last day of the numbers (YYYY-MM-DD), also for a preset. */
  since: string;
  until: string;
  /** First saved day, when that is later than `since`: the days before it are missing. */
  savedFrom: string | null;
  /** None of these days is saved yet: the page shows dashes for the zeros. */
  notSaved?: boolean;
  totals: AdsTotals;
  daily: AdsDailyPoint[];
  campaigns: AdsCampaignItem[];
  adSets: AdsAdSetItem[];
  ads: AdsAdItem[];
  leads: AdsLeadItem[];
  /** Ads that are live / currently eligible to serve. */
  liveAds: AdsLiveAd[];
}

export type AdsChangeAction =
  | 'status'
  | 'budget'
  | 'rename'
  | 'duplicate'
  | 'create_lead_campaign'
  /** Google: a search term as a negative keyword. */
  | 'exclude_term';
/** `campaign`, `adset` and `ad` can run; a creative, an image and a negative keyword cost nothing. */
export type AdsCreatedLevel = 'campaign' | 'adset' | 'ad' | 'creative' | 'image' | 'negative';

export interface AdsCreatedObject {
  level: AdsCreatedLevel;
  id: string;
  /** Of a copy: the lowest daily budget its source had in the 24 hours before. */
  dailyBudget?: number;
}

export interface AdsChangeLogItem {
  id: string;
  action: AdsChangeAction;
  level: string;
  entityId: string;
  entityName: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  created: AdsCreatedObject[];
  /** `unsure`: no clear answer from Meta or Google, or never finished. */
  result: 'ok' | 'failed' | 'partial' | 'unsure';
  error: string | null;
  createdAt: string;
  /** Null when the person is not in this workspace (support access). */
  userName: string | null;
}

export interface AdsLeadForm {
  id: string;
  name: string;
  /** ACTIVE, ARCHIVED, DELETED or DRAFT. */
  status: string;
  leadsCount: number | null;
  createdTime: string | null;
}

/** The lead forms of one Facebook Page of the client. */
export interface AdsLeadFormPage {
  pageId: string;
  pageName: string;
  forms: AdsLeadForm[];
  /** Why Meta did not give the forms of this Page. */
  error: string | null;
}

export interface AdsLeadFormsResult extends SavedInfo {
  pages: AdsLeadFormPage[];
}
