import 'server-only';
import {
  graphGet,
  type GraphApiError,
  type GraphConfig,
  type GraphList,
} from '../integrations/providers/meta/graph-client';
import {
  graphErrorText,
  isPermissionProblem,
  isTooFewPeople,
  readBreakdown,
  readValue,
  stopsSync,
  type InsightRow,
} from './insight-rows';

export type AccountInsightMetric = 'reach' | 'impressions' | 'profile_views' | 'website_clicks';

interface InsightRequest {
  /** Meta's metric name and the `SocialInsightDaily.metric` it is saved as. */
  metrics: [metric: string, saveAs: string][];
  /** Instagram gives every account metric except reach only as a total. */
  total?: boolean;
  breakdown?: string;
  /** Reads an answer with a breakdown: the key to save a line under, or null to leave it out. */
  splitKey?: (saveAs: string, dimension: string) => string | null;
}

/**
 * The numbers the reports use, one request each: a metric that Meta has retired fails the whole
 * call, so asking for several at once could lose the good ones too. Checked against Graph v26.
 *
 * Facebook retired page_impressions_unique for all versions in June 2026; media views replace
 * impressions. It has no Page metric for website clicks any more, so that one stays empty.
 */
const MAIN_REQUESTS: Record<'facebook' | 'instagram', InsightRequest[]> = {
  facebook: [
    { metrics: [['page_total_media_view_unique', 'reach']] },
    { metrics: [['page_media_view', 'impressions']] },
    { metrics: [['page_views_total', 'profile_views']] },
  ],
  instagram: [
    { metrics: [['reach', 'reach']] },
    { metrics: [['views', 'impressions']], total: true },
    { metrics: [['profile_views', 'profile_views']], total: true },
    { metrics: [['website_clicks', 'website_clicks']], total: true },
  ],
};

const REACH_AND_VIEWS: InsightRequest['metrics'] = [
  ['reach', 'reach'],
  ['views', 'views'],
];
const FOLLOWER_PARTS: Record<string, string> = {
  FOLLOWER: 'followers',
  NON_FOLLOWER: 'non_followers',
};
/** Meta's docs and answers use two names for some of them. */
const CONTENT_PARTS: Record<string, string> = {
  REEL: 'reels',
  REELS: 'reels',
  FEED: 'feed',
  POST: 'feed',
  CAROUSEL_CONTAINER: 'feed',
  STORY: 'story',
  AD: 'ad',
};

const partKey =
  (parts: Record<string, string>) =>
  (saveAs: string, dimension: string): string | null =>
    parts[dimension] ? `${saveAs}.${parts[dimension]}` : null;

/** Facebook marks a view with a yes or no: only the yes part is saved, the rest is the total minus it. */
const yesKey = (key: string) => (_: string, dimension: string) =>
  dimension === 'TRUE' || dimension === '1' ? key : null;

/** More numbers of the same day. Metrics that go together share a request. */
const MORE_REQUESTS: Record<'facebook' | 'instagram', InsightRequest[]> = {
  facebook: [
    {
      metrics: [
        ['page_post_engagements', 'post_engagements'],
        ['page_daily_follows_unique', 'follows'],
        ['page_daily_unfollows_unique', 'unfollows'],
        ['page_follows', 'page_follows'],
        ['page_total_actions', 'total_actions'],
        ['page_actions_post_reactions_total', 'reactions'],
      ],
    },
    {
      metrics: [
        ['page_video_views', 'video_views'],
        ['page_video_view_time', 'video_view_time_ms'],
      ],
    },
    {
      metrics: [['page_media_view', 'views']],
      breakdown: 'is_from_ads',
      splitKey: yesKey('views.from_ads'),
    },
    {
      metrics: [['page_media_view', 'views']],
      breakdown: 'is_from_followers',
      splitKey: yesKey('views.from_followers'),
    },
  ],
  instagram: [
    {
      metrics: [
        'accounts_engaged',
        'total_interactions',
        'likes',
        'comments',
        'saves',
        'shares',
        'replies',
        'reposts',
        'profile_links_taps',
      ].map((metric) => [metric, metric]),
      total: true,
    },
    {
      metrics: [['follows_and_unfollows', 'follows']],
      total: true,
      breakdown: 'follow_type',
      // The people who follow now came; the ones who don't any more left.
      splitKey: (_, dimension) =>
        ({ FOLLOWER: 'follows', NON_FOLLOWER: 'unfollows' })[dimension] ?? null,
    },
    {
      metrics: REACH_AND_VIEWS,
      total: true,
      breakdown: 'follow_type',
      splitKey: partKey(FOLLOWER_PARTS),
    },
    {
      metrics: REACH_AND_VIEWS,
      total: true,
      breakdown: 'media_product_type',
      splitKey: partKey(CONTENT_PARTS),
    },
  ],
};

export interface AccountInsightError {
  metric: string;
  code?: number;
  message: string;
}

/**
 * The parts of one metric. Instagram lists them under `total_value`; Facebook puts the breakdown's
 * name into the entries of `values`, one entry per part and day.
 */
function readSplit(rows: InsightRow[], metric: string, breakdown: string): [string, number][] {
  const lines = readBreakdown(rows, metric).map(({ values, value }): [string, number] => [
    values[0],
    value,
  ]);
  if (lines.length === 0) {
    const entries = rows.find((row) => row.name === metric)?.values ?? [];
    for (const entry of entries) {
      if (entry[breakdown] === undefined || entry.end_time !== entries[0].end_time) continue;
      if (typeof entry.value === 'number') lines.push([String(entry[breakdown]), entry.value]);
    }
  }
  return lines.map(([dimension, value]) => [dimension.toUpperCase(), value]);
}

async function readRequests(
  config: GraphConfig,
  provider: 'facebook' | 'instagram',
  accountId: string,
  token: string,
  requests: InsightRequest[]
): Promise<{
  values: Record<string, number>;
  errors: AccountInsightError[];
  /** Set when a missing permission ended it before the first number. */
  refused?: GraphApiError;
}> {
  const values: Record<string, number> = {};
  const errors: AccountInsightError[] = [];

  const ask = async (request: InsightRequest, metrics: InsightRequest['metrics']) => {
    const res = await graphGet<GraphList<InsightRow>>(config, `${accountId}/insights`, token, {
      metric: metrics.map(([metric]) => metric).join(','),
      period: 'day',
      ...(request.total ? { metric_type: 'total_value' } : {}),
      ...(request.breakdown ? { breakdown: request.breakdown } : {}),
    });
    for (const [metric, saveAs] of metrics) {
      if (request.breakdown && request.splitKey) {
        for (const [dimension, value] of readSplit(res.data ?? [], metric, request.breakdown)) {
          const key = request.splitKey(saveAs, dimension);
          if (key) values[key] = (values[key] ?? 0) + value;
        }
        continue;
      }
      const value = readValue(res.data, metric);
      if (value !== null) values[saveAs] = value;
    }
  };

  const note = (metrics: InsightRequest['metrics'], error: unknown) => {
    const metric = metrics.map(([name]) => name).join(',');
    const message = graphErrorText(error);
    const code = (error as GraphApiError).code;
    errors.push({ metric, message, ...(typeof code === 'number' ? { code } : {}) });
    console.warn(
      `[analytics-worker] ${provider}:${accountId} insight "${metric}" unavailable: ${message}`
    );
  };

  for (const request of requests) {
    try {
      await ask(request, request.metrics);
    } catch (error) {
      if (stopsSync(error)) throw error;
      const refused = isPermissionProblem(error);
      if (refused || request.metrics.length === 1) {
        note(request.metrics, error);
        if (refused && Object.keys(values).length === 0) return { values, errors, refused: error };
        continue;
      }
      // One bad metric fails the group: ask one by one to keep the good ones.
      for (const metric of request.metrics) {
        try {
          await ask(request, [metric]);
        } catch (single) {
          if (stopsSync(single)) throw single;
          note([metric], single);
        }
      }
    }
  }
  return { values, errors };
}

/**
 * The latest daily numbers of a Facebook Page or Instagram account. A number Meta doesn't give is
 * left out. Dead tokens and rate limits are thrown for the caller to handle; so is a permission that
 * is missing from the start, because every further request would fail the same way.
 */
export async function fetchAccountInsights(
  config: GraphConfig,
  provider: 'facebook' | 'instagram',
  accountId: string,
  token: string
): Promise<Partial<Record<AccountInsightMetric, number>>> {
  const requests = MAIN_REQUESTS[provider];
  const { values, refused } = await readRequests(config, provider, accountId, token, requests);
  if (refused) throw refused;
  return values;
}

/**
 * All daily numbers, with Meta's reason for each one it refused, so the page can say why numbers are
 * missing. A missing permission is one of those reasons; dead tokens and rate limits are thrown.
 */
export async function fetchAccountInsightsDetailed(
  config: GraphConfig,
  provider: 'facebook' | 'instagram',
  accountId: string,
  token: string
): Promise<{ values: Record<string, number>; errors: AccountInsightError[] }> {
  const requests = [...MAIN_REQUESTS[provider], ...MORE_REQUESTS[provider]];
  const { values, errors } = await readRequests(config, provider, accountId, token, requests);
  return { values, errors };
}

export type AudienceKind = 'follower' | 'engaged';
export type AudienceBreakdown = 'age' | 'gender' | 'age_gender' | 'city' | 'country';

export interface AudienceSnapshot {
  kind: AudienceKind;
  breakdown: AudienceBreakdown;
  /** Biggest first. The key of `age_gender` is `25-34|F`. */
  rows: { key: string; value: number }[];
}

const AUDIENCE_METRICS: [AudienceKind, string][] = [
  ['follower', 'follower_demographics'],
  ['engaged', 'engaged_audience_demographics'],
];
const AUDIENCE_BREAKDOWNS: [AudienceBreakdown, string][] = [
  ['age', 'age'],
  ['gender', 'gender'],
  ['age_gender', 'age,gender'],
  ['city', 'city'],
  ['country', 'country'],
];

/**
 * Who follows an Instagram account and who reacts to it, this month. Meta answers only from 100
 * followers, and with 100 reactions, up; what comes back empty is left out.
 */
export async function fetchAudienceDemographics(
  config: GraphConfig,
  igUserId: string,
  token: string
): Promise<{ snapshots: AudienceSnapshot[]; errors: AccountInsightError[] }> {
  const snapshots: AudienceSnapshot[] = [];
  const errors: AccountInsightError[] = [];

  for (const [kind, metric] of AUDIENCE_METRICS) {
    for (const [breakdown, dimension] of AUDIENCE_BREAKDOWNS) {
      try {
        const res = await graphGet<GraphList<InsightRow>>(config, `${igUserId}/insights`, token, {
          metric,
          period: 'lifetime',
          timeframe: 'this_month',
          metric_type: 'total_value',
          breakdown: dimension,
        });
        const wanted = dimension.split(',');
        const rows = readBreakdown(res.data, metric)
          .map(({ keys, values, value }) => ({
            // Meta may list the dimensions in another order than asked.
            key: wanted
              .map((name, index) => values[keys.includes(name) ? keys.indexOf(name) : index])
              .join('|'),
            value,
          }))
          .sort((a, b) => b.value - a.value);
        if (rows.length > 0) snapshots.push({ kind, breakdown, rows });
      } catch (error) {
        if (stopsSync(error)) throw error;
        errors.push({
          metric: `${metric} by ${dimension}`,
          message: graphErrorText(error),
          ...(typeof (error as GraphApiError).code === 'number'
            ? { code: (error as GraphApiError).code }
            : {}),
        });
        if (isPermissionProblem(error)) return { snapshots, errors };
        // The other breakdowns of a group that is too small are refused as well.
        if (isTooFewPeople(error)) break;
      }
    }
  }
  return { snapshots, errors };
}
