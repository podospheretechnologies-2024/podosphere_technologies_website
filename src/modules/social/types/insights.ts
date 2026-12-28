import type { DailyNumbers } from './analytics';

/** Response of GET /api/social/insights. Numbers are null when nothing is saved, never a stand-in 0. */

export type SourceState = 'ok' | 'no_data' | 'not_connected' | 'error' | 'hidden';

export type InsightSourceKey = 'metaAds' | 'googleAds' | 'social' | 'shopify' | 'website' | 'blogs';

export interface InsightSource {
  state: SourceState;
  /** Plain sentence for the user when the state is not `ok`. */
  reason: string | null;
  lastSyncedAt: string | null;
  /** First saved day (YYYY-MM-DD), only when it is later than the range's start: totals are partial then. */
  savedFrom: string | null;
}

export interface MetaAdsNumbers {
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  leads: number | null;
  purchases: number | null;
  purchaseValue: number | null;
  roas: number | null;
}

export interface MetaAdsAccountInsight extends MetaAdsNumbers {
  id: string;
  name: string;
  currency: string;
  needsReconnect: boolean;
}

export interface MetaAdsInsight extends InsightSource, MetaAdsNumbers {
  /** Null when the client's accounts use different currencies; money totals are null then too. */
  currency: string | null;
  accounts: MetaAdsAccountInsight[];
}

export interface GoogleAdsInsight extends InsightSource {
  /** Linked accounts. Google Ads numbers are read live, they are not stored. */
  accounts: number;
  /** Currency of the first linked account, the one the live numbers come from. */
  currency: string | null;
}

export interface SocialChannelInsight {
  id: string;
  name: string;
  provider: string;
  needsReconnect: boolean;
  /** Latest saved follower count. */
  followers: number | null;
  /** Like the source's `savedFrom`, for this channel alone. */
  savedFrom: string | null;
  /** Sums of the saved daily values in the range. */
  reach: number | null;
  impressions: number | null;
  profileViews: number | null;
  websiteClicks: number | null;
  /** The same and all further daily numbers added up, by `SocialInsightDaily.metric`. */
  daily: DailyNumbers;
}

export interface SocialInsight extends InsightSource {
  channels: SocialChannelInsight[];
}

export interface ShopifyInsight extends InsightSource {
  shopDomain: string | null;
  currency: string | null;
  sales: number | null;
  orders: number | null;
  aov: number | null;
  sessions: number | null;
}

export interface WebsiteInsight extends InsightSource {
  propertyName: string | null;
  currency: string | null;
  sessions: number | null;
  users: number | null;
  newUsers: number | null;
  engagedSessions: number | null;
  purchases: number | null;
  revenue: number | null;
  /**
   * From the newest 30-day snapshot, which has its own dates. Null with all clients, or until the
   * first sync that saves pages and events.
   */
  last30Days: {
    from: string;
    to: string;
    formLeads: number;
    topPages: { path: string; views: number }[];
  } | null;
}

export interface BlogsInsight extends InsightSource {
  ideas: number;
  /** Drafts, including the ones sent back for changes. */
  drafts: number;
  approved: number;
  published: number;
  publishedInRange: number;
  lastPublished: { title: string; url: string | null; at: string | null } | null;
}

export interface ClientInsights {
  id: string;
  name: string;
  clientType: string | null;
  metaAds: MetaAdsInsight;
  googleAds: GoogleAdsInsight;
  social: SocialInsight;
  shopify: ShopifyInsight;
  website: WebsiteInsight;
  blogs: BlogsInsight;
  /** Posts of the last 30 days that failed on at least one channel and still wait for someone. */
  failedPosts: {
    count: number;
    /** Planned day of the newest one, YYYY-MM-DD. */
    lastDay: string;
    /** Where the newest one failed. It can be live on its other channels. */
    lastChannels: { provider: string; name: string; mayBeLive: boolean }[];
  } | null;
}

export interface InsightsResponse {
  range: { from: string; to: string; label: string };
  mode: 'client' | 'all';
  /** Whether the workspace has a Google Ads login at all; null when ads are hidden for this user. */
  googleAdsConnected: boolean | null;
  clients: ClientInsights[];
}

export type InsightsPreset = '7d' | '30d' | 'month' | 'custom';
