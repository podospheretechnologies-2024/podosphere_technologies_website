export type AnalyticsOutcome = 'published' | 'error';

export interface AnalyticsTotals {
  published: number;
  failed: number;
  /** Upcoming queued posts, independent of the selected range. */
  scheduled: number;
  drafts: number;
}

export interface AnalyticsPostMetrics {
  likes: number | null;
  views: number | null;
  comments: number | null;
  shares: number | null;
  reach: number | null;
  impressions: number | null;
  engagement: number | null;
  saved: number | null;
  clicks: number | null;
}

/** Numbers of one post that only some post types have. Meta's docs give no unit for the times; they come in milliseconds. */
export interface PostExtraMetrics {
  watchTimeAvgMs?: number;
  watchTimeTotalMs?: number;
  /** Percent of views skipped in the first 3 seconds (reels). */
  skipRate?: number;
  follows?: number;
  profileVisits?: number;
  /** What people did on the profile, by action type. */
  profileActivity?: Record<string, number>;
  reposts?: number;
  replies?: number;
  linkClicks?: number;
  /** Story taps: tap_forward, tap_back, tap_exit, swipe_forward. */
  navigation?: Record<string, number>;
  /** Facebook reactions by type. */
  reactions?: Record<string, number>;
  videoViews?: number;
  videoAvgTimeMs?: number;
  videoViewTimeMs?: number;
}

/** Saved daily numbers added up over a range, by `SocialInsightDaily.metric`. */
export type DailyNumbers = Record<string, number>;

export interface AnalyticsChannel {
  id: string;
  name: string;
  picture: string | null;
  providerIdentifier: string;
  providerName: string;
  published: number;
  failed: number;
  /** Upcoming queued posts and drafts, independent of the selected range. */
  scheduled: number;
  drafts: number;
  /** Summed Meta engagement metrics for published posts in the range. */
  metrics: AnalyticsPostMetrics;
  /** The account's own daily numbers over the range, by `SocialInsightDaily.metric`. */
  daily: DailyNumbers;
}

export interface AnalyticsActivity {
  date: string;
  outcome: AnalyticsOutcome;
  channelId: string;
}

export interface AnalyticsPost {
  id: string;
  content: string;
  publishDate: string;
  releaseUrl: string | null;
  thumbnailUrl: string | null;
  channel: {
    id: string;
    name: string;
    picture: string | null;
    providerIdentifier: string;
    providerName: string;
  };
  metrics: AnalyticsPostMetrics;
  /** Numbers only some post types have; null when none is saved. */
  extra: PostExtraMetrics | null;
  /** True when live platform metrics could not be loaded (permissions, unsupported network, etc.). */
  metricsUnavailable: boolean;
}

export interface AnalyticsSummary {
  totals: AnalyticsTotals;
  /** Percentage of published posts among published + failed, or null when nothing ran. */
  successRate: number | null;
  channels: AnalyticsChannel[];
  activity: AnalyticsActivity[];
  posts: AnalyticsPost[];
}

/** One weekday × hour cell for the best-times heatmap (0 = Sunday). */
export interface BestTimesCell {
  weekday: number;
  hour: number;
  postCount: number;
  /** Mean of likes + comments + reach across posts in this slot. */
  avgScore: number;
  totalLikes: number;
  totalComments: number;
  totalReach: number;
}

export interface BestTimesSuggestion {
  weekday: number;
  hour: number;
  avgScore: number;
  postCount: number;
  label: string;
}

export interface BestTimesResult {
  integrationId: string;
  channelName: string;
  providerIdentifier: string;
  timeZone: string;
  lookbackDays: number;
  postCount: number;
  /** Dense 7×24 grid (Sun→Sat, hours 0–23). */
  cells: BestTimesCell[];
  /** Top slots by avgScore (min sample size applied server-side). */
  suggested: BestTimesSuggestion[];
}

/** `checking`: Meta is being asked for the first time which permissions the channel has. */
export type MetaAccessReason =
  'ok' | 'permission' | 'checking' | 'token' | 'small_account' | 'waiting';

/** Why a Facebook or Instagram channel has, or misses, its numbers. Never holds a token. */
export interface MetaAccess {
  tokenValid: boolean;
  /** Names of the Meta permissions that were not approved. */
  missing: string[];
  lastInsightError: string | null;
  lastInsightSuccessAt: string | null;
  reason: MetaAccessReason;
}

export interface AudienceRow {
  key: string;
  value: number;
}

/** Shares of one group (followers, or the people who reacted), biggest first. */
export interface AudienceGroup {
  /** First day of the month the numbers are from (YYYY-MM-DD). */
  month: string;
  age: AudienceRow[];
  gender: AudienceRow[];
  /** Keys like `25-34|F`. */
  ageGender: AudienceRow[];
  city: AudienceRow[];
  country: AudienceRow[];
}

export interface ChannelDemographics {
  follower: AudienceGroup | null;
  engaged: AudienceGroup | null;
  /** Reach and views of the last 30 days, split by who saw it and by content type. */
  last30Days: DailyNumbers;
}
