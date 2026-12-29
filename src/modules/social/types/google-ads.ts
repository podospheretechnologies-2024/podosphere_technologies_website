import type {
  AdsAdItem,
  AdsAdSetItem,
  AdsCampaignItem,
  AdsDailyPoint,
  AdsTotals,
  SavedInfo,
} from './ads';

export interface GoogleAdsAccountItem {
  /** Customer id, digits only (e.g. "1234567890"). */
  id: string;
  name: string;
  currency: string;
  timeZone: string;
  /** Google customer status, e.g. ENABLED, SUSPENDED, CANCELED. */
  status: string;
  /** Assigned Podo client, if any. */
  clientId: string | null;
}

export interface GoogleAdsConnectionSummary {
  connected: boolean;
  /** OAuth client id/secret and developer token are all set on the server. */
  configured: boolean;
  /** Which env vars are missing when `configured` is false. */
  missing: string[];
  email?: string;
  name?: string | null;
  picture?: string | null;
  lastSyncedAt?: string | null;
  /** Last account-discovery problem (e.g. developer token not approved). */
  lastError?: string | null;
}

export interface GoogleAdsStatusResponse {
  connection: GoogleAdsConnectionSummary;
  accounts: GoogleAdsAccountItem[];
}

export interface GoogleAdsCampaignItem extends AdsCampaignItem {
  /** One budget for several campaigns; null when Google did not say. */
  sharedBudget: boolean | null;
}

/** Same shape the Meta overview uses, so tables and totals can share formatting. */
export interface GoogleAdsOverview extends SavedInfo {
  account: GoogleAdsAccountItem;
  since: string;
  until: string;
  /** First saved day, when that is later than `since`: the days before it are missing. */
  savedFrom: string | null;
  totals: AdsTotals;
  daily: AdsDailyPoint[];
  campaigns: GoogleAdsCampaignItem[];
  /** Ad groups, mapped onto the ad-set shape. */
  adGroups: AdsAdSetItem[];
  ads: AdsAdItem[];
}

export type GoogleAdsWriteKind = 'campaign' | 'ad_group' | 'ad';

/** How close a search must be to an excluded term. Broad is left out: it can stop too much. */
export type GoogleAdsExcludeMatch = 'EXACT' | 'PHRASE';

/** Money is in the currency people read; shares and rates are 0 to 1. */
interface Numbers {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  costPerConversion: number | null;
}

interface InAdGroup {
  campaignId: string;
  campaignName: string;
  adGroupId: string;
  adGroupName: string;
}

export interface GoogleAdsSearchTermRow extends Numbers, InAdGroup {
  term: string;
  /** The keyword with the most spend on this search; null when Google does not name one. */
  keyword: string | null;
  matchType: string | null;
  /** How many other keywords brought this search too. */
  moreKeywords: number;
  /** Of Google: ADDED, EXCLUDED, ADDED_EXCLUDED or NONE. */
  status: string;
}

export interface GoogleAdsKeywordRow extends Numbers, InAdGroup {
  id: string;
  text: string;
  matchType: string;
  status: string;
  /** 1 to 10; null when Google has too little to go by. */
  qualityScore: number | null;
}

/** One device, place, hour, age or gender. */
export interface GoogleAdsSplitRow extends Numbers {
  key: string;
  label: string;
}

export interface GoogleAdsCampaignNumbersRow extends Numbers {
  id: string;
  name: string;
  status: string;
  conversionValue: number;
  /** Conversion value per unit of money spent. */
  roas: number | null;
  conversionRate: number | null;
  bidStrategy: string | null;
  sharedBudget: boolean | null;
  impressionShare: number | null;
  lostToBudget: number | null;
  lostToRank: number | null;
}

export interface GoogleAdsConversionRow {
  action: string;
  category: string;
  conversions: number;
  value: number;
}

export interface GoogleAdsRecommendationRow {
  type: string;
  campaignIds: string[];
  /** What Google expects to change in a week; null when it gives no estimate. */
  effect: { clicks: number; spend: number; conversions: number } | null;
}

export interface GoogleAdsLeadRow {
  id: string;
  submittedAt: string | null;
  campaignName: string | null;
  answers: { question: string; answer: string }[];
}

export interface GoogleAdsReportRows {
  search_terms: GoogleAdsSearchTermRow;
  keywords: GoogleAdsKeywordRow;
  devices: GoogleAdsSplitRow;
  places: GoogleAdsSplitRow;
  hours: GoogleAdsSplitRow;
  ages: GoogleAdsSplitRow;
  genders: GoogleAdsSplitRow;
  campaigns: GoogleAdsCampaignNumbersRow;
  conversions: GoogleAdsConversionRow;
  recommendations: GoogleAdsRecommendationRow;
  leads: GoogleAdsLeadRow;
}

export type GoogleAdsReportView = keyof GoogleAdsReportRows;

export interface GoogleAdsReport<
  V extends GoogleAdsReportView = GoogleAdsReportView,
> extends SavedInfo {
  rows: GoogleAdsReportRows[V][];
  /** What the person has to know about these rows, e.g. that there are more. */
  note: string | null;
}
