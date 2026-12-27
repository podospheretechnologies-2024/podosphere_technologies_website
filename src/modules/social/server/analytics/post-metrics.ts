import 'server-only';
import { decrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import type { AnalyticsPostMetrics, PostExtraMetrics } from '../../types/analytics';
import {
  GraphApiError,
  graphGet,
  type GraphConfig,
  type GraphList,
} from '../integrations/providers/meta/graph-client';
import {
  graphErrorText,
  isBadMetric,
  isPermissionProblem,
  isTooFewPeople,
  readParts,
  readValue,
  stopsSync,
  type InsightRow,
} from './insight-rows';

/** A post takes 2 to 4 calls; more only when Meta refuses a group and each metric is asked alone. */
const POST_TIMEOUT_MS = 15_000;

/**
 * Dead tokens and rate limits that came only after the timeout, by the channel's encrypted token:
 * the channel's next post throws them, so the sync still hears of it.
 */
const lateStops = new Map<string, { error: GraphApiError; at: number }>();
/** Later than this, Meta may well answer again. */
const LATE_STOP_MS = 60_000;

export interface PostMetricsResult {
  metrics: AnalyticsPostMetrics;
  extra: PostExtraMetrics;
  /** True when Meta gave no number at all. */
  unavailable: boolean;
  /** Why numbers are missing: Meta's words, or `timeout`. */
  error?: string;
}

const emptyMetrics = (): AnalyticsPostMetrics => ({
  likes: null,
  views: null,
  comments: null,
  shares: null,
  reach: null,
  impressions: null,
  engagement: null,
  saved: null,
  clicks: null,
});

function graphConfig(): GraphConfig {
  const env = getServerEnv();
  return { version: env.META_GRAPH_VERSION, appSecret: env.META_APP_SECRET || undefined };
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Filled step by step, so a timeout still returns what has arrived. */
interface PostRead {
  config: GraphConfig;
  token: string;
  postId: string;
  metrics: AnalyticsPostMetrics;
  extra: PostExtraMetrics;
  error?: string;
  /** No permission, the post is gone, or nobody waits any more: no further calls. */
  stop?: boolean;
}

/** Meta's subcode for "this object does not exist", e.g. a post deleted on Instagram. */
const GONE_SUBCODE = 33;

function noteError(read: PostRead, error: unknown): void {
  read.error ??= isTooFewPeople(error)
    ? 'Not enough people have seen it yet'
    : graphErrorText(error);
  const gone = error instanceof GraphApiError && error.subcode === GONE_SUBCODE;
  if (gone || isPermissionProblem(error)) read.stop = true;
}

/** Post insights in one call. If Meta refuses the group, each metric is asked alone to keep the good ones. */
async function askInsights(
  read: PostRead,
  metrics: string[],
  params: Record<string, string> = {}
): Promise<InsightRow[]> {
  if (read.stop) return [];
  const ask = async (metric: string) => {
    const path = `${read.postId}/insights`;
    const res = await graphGet<GraphList<InsightRow>>(read.config, path, read.token, {
      metric,
      ...params,
    });
    return res.data ?? [];
  };

  try {
    return await ask(metrics.join(','));
  } catch (error) {
    if (stopsSync(error)) throw error;
    const gone = error instanceof GraphApiError && error.subcode === GONE_SUBCODE;
    if (metrics.length === 1 || gone || !isBadMetric(error)) {
      noteError(read, error);
      return [];
    }
  }

  const rows: InsightRow[] = [];
  for (const metric of metrics) {
    if (read.stop) break;
    try {
      rows.push(...(await ask(metric)));
    } catch (error) {
      if (stopsSync(error)) throw error;
      noteError(read, error);
    }
  }
  return rows;
}

function setExtra(read: PostRead, rows: InsightRow[], names: Record<string, NumberKey>): void {
  for (const [metric, key] of Object.entries(names)) {
    const value = readValue(rows, metric);
    if (value !== null) read.extra[key] = value;
  }
}

function setParts(
  read: PostRead,
  rows: InsightRow[],
  metric: string,
  key: 'profileActivity' | 'navigation' | 'reactions'
): void {
  const parts = readParts(rows, metric);
  if (!parts) return;
  read.extra[key] = Object.fromEntries(
    Object.entries(parts).map(([name, value]) => [name.toLowerCase(), value])
  );
}

type NumberKey = {
  [K in keyof PostExtraMetrics]-?: NonNullable<PostExtraMetrics[K]> extends number ? K : never;
}[keyof PostExtraMetrics];

interface FacebookPostFields {
  likes?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number } };
  reactions?: { summary?: { total_count?: number } };
  shares?: { count?: number };
  attachments?: { data?: { media_type?: string; type?: string }[] };
}

const FACEBOOK_COUNTS =
  'likes.summary(true).limit(0),comments.summary(true).limit(0),reactions.summary(true).limit(0),shares';

async function facebookFields(read: PostRead): Promise<FacebookPostFields | null> {
  // The kind of post is only a hint; without the right to read it the counts must still come.
  for (const fields of [`${FACEBOOK_COUNTS},attachments{media_type,type}`, FACEBOOK_COUNTS]) {
    if (read.stop) return null;
    try {
      return await graphGet<FacebookPostFields>(read.config, read.postId, read.token, { fields });
    } catch (error) {
      if (stopsSync(error) || !(error instanceof GraphApiError)) throw error;
      const gone = error.subcode === GONE_SUBCODE;
      if (gone) read.stop = true;
      if (gone || fields === FACEBOOK_COUNTS) {
        read.error ??= graphErrorText(error);
        return null;
      }
    }
  }
  return null;
}

async function facebookMetrics(read: PostRead): Promise<void> {
  const { metrics } = read;
  const post = await facebookFields(read);
  metrics.likes = num(post?.reactions?.summary?.total_count ?? post?.likes?.summary?.total_count);
  metrics.comments = num(post?.comments?.summary?.total_count);
  metrics.shares = num(post?.shares?.count);
  const interactions = [metrics.likes, metrics.comments, metrics.shares].filter(
    (value): value is number => value !== null
  );
  if (interactions.length > 0) {
    metrics.engagement = interactions.reduce((sum, value) => sum + value, 0);
  }

  // Graph v26: post_impressions* and post_engaged_users are gone; media views replace them.
  const rows = await askInsights(read, [
    'post_media_view',
    'post_total_media_view_unique',
    'post_clicks_by_type',
    'post_reactions_by_type_total',
  ]);
  metrics.views = readValue(rows, 'post_media_view');
  metrics.impressions = metrics.views;
  metrics.reach = readValue(rows, 'post_total_media_view_unique');
  metrics.clicks = readValue(rows, 'post_clicks_by_type');
  setParts(read, rows, 'post_reactions_by_type_total', 'reactions');

  const isVideo = post?.attachments?.data?.some((item) =>
    /video|reel/i.test(`${item.media_type} ${item.type}`)
  );
  if (!isVideo) return;
  const video = await askInsights(read, [
    'post_video_views',
    'post_video_avg_time_watched',
    'post_video_view_time',
  ]);
  setExtra(read, video, {
    post_video_views: 'videoViews',
    post_video_avg_time_watched: 'videoAvgTimeMs',
    post_video_view_time: 'videoViewTimeMs',
  });
}

const COMMON_MEDIA_METRICS = [
  'reach',
  'views',
  'saved',
  'shares',
  'likes',
  'comments',
  'total_interactions',
];

/** What each kind of Instagram post can answer; asking a reel for follows fails the whole call. */
const MEDIA_METRICS: Record<string, string[]> = {
  FEED: [...COMMON_MEDIA_METRICS, 'reposts', 'follows', 'profile_visits'],
  REELS: [
    ...COMMON_MEDIA_METRICS,
    'reposts',
    'ig_reels_avg_watch_time',
    'ig_reels_video_view_total_time',
    'reels_skip_rate',
  ],
  STORY: [
    'reach',
    'views',
    'replies',
    'shares',
    'reposts',
    'follows',
    'profile_visits',
    'link_clicks',
    'total_interactions',
  ],
};

interface InstagramMediaFields {
  like_count?: number;
  comments_count?: number;
  media_product_type?: string;
}

async function instagramMetrics(read: PostRead, knownType?: 'STORY'): Promise<void> {
  const { metrics } = read;
  let type: string | undefined = knownType;

  if (!type) {
    try {
      const media = await graphGet<InstagramMediaFields>(read.config, read.postId, read.token, {
        fields: 'like_count,comments_count,media_type,media_product_type',
      });
      type = media.media_product_type;
      metrics.likes = num(media.like_count);
      // For a story the comments are its replies, see below.
      if (type !== 'STORY') metrics.comments = num(media.comments_count);
    } catch (error) {
      if (stopsSync(error) || !(error instanceof GraphApiError)) throw error;
      read.error ??= graphErrorText(error);
      if (error.subcode === GONE_SUBCODE) read.stop = true;
    }
  }

  const rows = await askInsights(
    read,
    MEDIA_METRICS[type ?? ''] ?? COMMON_MEDIA_METRICS,
    type === 'STORY' ? {} : { period: 'lifetime' }
  );
  metrics.reach = readValue(rows, 'reach');
  metrics.views = readValue(rows, 'views');
  metrics.impressions = metrics.views;
  metrics.saved = readValue(rows, 'saved');
  metrics.shares = readValue(rows, 'shares');
  metrics.likes ??= readValue(rows, 'likes');
  metrics.comments ??= readValue(rows, type === 'STORY' ? 'replies' : 'comments');
  metrics.engagement = readValue(rows, 'total_interactions');
  setExtra(read, rows, {
    reposts: 'reposts',
    follows: 'follows',
    profile_visits: 'profileVisits',
    replies: 'replies',
    link_clicks: 'linkClicks',
    // Meta's docs give no unit for the two times; they come in milliseconds.
    ig_reels_avg_watch_time: 'watchTimeAvgMs',
    ig_reels_video_view_total_time: 'watchTimeTotalMs',
    reels_skip_rate: 'skipRate',
  });

  // These two come split by what people did, which needs a call of its own.
  if (rows.length === 0) return;
  if (type === 'FEED') {
    const activity = await askInsights(read, ['profile_activity'], { breakdown: 'action_type' });
    setParts(read, activity, 'profile_activity', 'profileActivity');
  } else if (type === 'STORY') {
    const taps = await askInsights(read, ['navigation'], {
      breakdown: 'story_navigation_action_type',
    });
    setParts(read, taps, 'navigation', 'navigation');
  }
}

/**
 * The numbers of one Facebook or Instagram post. Dead tokens and rate limits are thrown; every other
 * problem comes back in `error`, next to the numbers that did arrive.
 */
export async function fetchPostMetrics(
  providerIdentifier: string,
  releaseId: string | null,
  encryptedAccessToken: string,
  knownType?: 'STORY'
): Promise<PostMetricsResult> {
  const nothing: PostMetricsResult = { metrics: emptyMetrics(), extra: {}, unavailable: true };
  if (!releaseId) return nothing;
  if (providerIdentifier !== 'facebook' && providerIdentifier !== 'instagram') return nothing;

  const late = lateStops.get(encryptedAccessToken);
  lateStops.delete(encryptedAccessToken);
  if (late && Date.now() - late.at < LATE_STOP_MS) throw late.error;

  const metrics = emptyMetrics();
  const extra: PostExtraMetrics = {};
  let error: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const read: PostRead = {
      config: graphConfig(),
      token: decrypt(encryptedAccessToken),
      postId: releaseId,
      metrics,
      extra,
    };
    const work =
      providerIdentifier === 'facebook' ? facebookMetrics(read) : instagramMetrics(read, knownType);
    const timedOut = await Promise.race([
      work.then(() => false),
      new Promise<true>((resolve) => {
        timer = setTimeout(() => resolve(true), POST_TIMEOUT_MS);
      }),
    ]);
    error = timedOut ? 'timeout' : read.error;
    if (timedOut) {
      read.stop = true;
      work.catch((caught) => {
        if (stopsSync(caught)) {
          lateStops.set(encryptedAccessToken, { error: caught, at: Date.now() });
        }
      });
    }
  } catch (caught) {
    if (stopsSync(caught)) throw caught;
    error = graphErrorText(caught);
  } finally {
    clearTimeout(timer);
  }

  const unavailable =
    Object.values(metrics).every((value) => value === null) && Object.keys(extra).length === 0;
  // A copy: after a timeout the slow calls may still write into the originals.
  return { metrics: { ...metrics }, extra: { ...extra }, unavailable, ...(error ? { error } : {}) };
}
