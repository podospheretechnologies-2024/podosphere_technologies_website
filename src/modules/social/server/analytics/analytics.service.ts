import 'server-only';
import { todayIn } from '@/shared/lib/metric-window';
import { HttpError } from '@/shared/server/http-error';
import type { ScopeCustomerIds } from '@/shared/server/client-scope';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { ANALYTICS_MAX_RANGE_DAYS } from '../../config/analytics';
import type {
  AnalyticsChannel,
  AnalyticsPost,
  AnalyticsPostMetrics,
  AnalyticsSummary,
  BestTimesCell,
  BestTimesResult,
  BestTimesSuggestion,
  PostExtraMetrics,
} from '../../types/analytics';
import type { PostMedia } from '../../types/post';
import { integrationRegistry } from '../integrations/core/integration.registry';
import { analyticsRepository } from './analytics.repository';
import type { AnalyticsQuery, BestTimesQuery } from './analytics.schema';
import { sumDailyNumbers } from './daily-numbers';

const BEST_TIMES_LOOKBACK_DAYS = 180;
const BEST_TIMES_MIN_SAMPLE = 2;
const BEST_TIMES_TOP_N = 3;
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_FROM_SHORT: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** Keep under typical reverse-proxy 60s limits (504). */
const ANALYTICS_BUDGET_MS = 45_000;
const META_HISTORY_BUDGET_MS = 28_000;
const METRICS_CONCURRENCY = 4;
const CHANNEL_SYNC_CONCURRENCY = 4;
/** Full insight enrichment is expensive (esp. Instagram); seed counts cover the rest. */
const MAX_POSTS_WITH_INSIGHTS = 24;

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

function addMetric(current: number | null, next: number | null): number | null {
  if (next === null) return current;
  return (current ?? 0) + next;
}

function mergeMetrics(
  primary: AnalyticsPostMetrics,
  seed: AnalyticsPostMetrics
): AnalyticsPostMetrics {
  return {
    likes: primary.likes ?? seed.likes,
    views: primary.views ?? seed.views,
    comments: primary.comments ?? seed.comments,
    shares: primary.shares ?? seed.shares,
    reach: primary.reach ?? seed.reach,
    impressions: primary.impressions ?? seed.impressions,
    engagement: primary.engagement ?? seed.engagement,
    saved: primary.saved ?? seed.saved,
    clicks: primary.clicks ?? seed.clicks,
  };
}

function hasSeedCounts(metrics: AnalyticsPostMetrics): boolean {
  return (
    metrics.likes !== null ||
    metrics.comments !== null ||
    metrics.shares !== null ||
    metrics.reach !== null ||
    metrics.impressions !== null
  );
}

function remainingMs(deadline: number): number {
  return Math.max(0, deadline - Date.now());
}

async function withBudget<T>(budgetMs: number, work: Promise<T>, fallback: T): Promise<T> {
  if (budgetMs <= 0) return fallback;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), budgetMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function mapPool<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>) {
  if (items.length === 0) return [] as R[];
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

function thumbnailFromMedia(media: unknown): string | null {
  if (!Array.isArray(media) || media.length === 0) return null;
  const first = media[0] as PostMedia;
  return typeof first?.url === 'string' ? first.url : null;
}

function providerNameOf(identifier: string) {
  return integrationRegistry.get(identifier)?.name ?? identifier;
}

function weekdayAndHourInZone(date: Date, timeZone: string): { weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date);
  const weekdayLabel = parts.find((part) => part.type === 'weekday')?.value ?? 'Sun';
  let hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  if (hour === 24) hour = 0;
  return { weekday: WEEKDAY_FROM_SHORT[weekdayLabel] ?? 0, hour };
}

function engagementScore(
  likes: number | null,
  comments: number | null,
  reach: number | null
): number {
  return (likes ?? 0) + (comments ?? 0) + (reach ?? 0);
}

function emptyBestTimesCell(weekday: number, hour: number): BestTimesCell {
  return {
    weekday,
    hour,
    postCount: 0,
    avgScore: 0,
    totalLikes: 0,
    totalComments: 0,
    totalReach: 0,
  };
}

function formatSlotLabel(weekday: number, hour: number): string {
  const day = WEEKDAY_SHORT[weekday] ?? 'Sun';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const suffix = hour < 12 ? 'am' : 'pm';
  return `${day} ${h12}:00 ${suffix}`;
}

function aggregateBestTimes(
  posts: {
    publishedAt: Date;
    likes: number | null;
    comments: number | null;
    reach: number | null;
  }[],
  timeZone: string
): { cells: BestTimesCell[]; suggested: BestTimesSuggestion[] } {
  const buckets = new Map<string, BestTimesCell>();
  for (let weekday = 0; weekday < 7; weekday += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      buckets.set(`${weekday}:${hour}`, emptyBestTimesCell(weekday, hour));
    }
  }

  for (const post of posts) {
    const { weekday, hour } = weekdayAndHourInZone(post.publishedAt, timeZone);
    const key = `${weekday}:${hour}`;
    const cell = buckets.get(key) ?? emptyBestTimesCell(weekday, hour);
    cell.postCount += 1;
    cell.totalLikes += post.likes ?? 0;
    cell.totalComments += post.comments ?? 0;
    cell.totalReach += post.reach ?? 0;
    cell.avgScore += engagementScore(post.likes, post.comments, post.reach);
    buckets.set(key, cell);
  }

  const cells = [...buckets.values()].map((cell) => ({
    ...cell,
    avgScore: cell.postCount > 0 ? Math.round((cell.avgScore / cell.postCount) * 10) / 10 : 0,
  }));

  const suggested = cells
    .filter((cell) => cell.postCount >= BEST_TIMES_MIN_SAMPLE)
    .sort((a, b) => b.avgScore - a.avgScore || b.postCount - a.postCount)
    .slice(0, BEST_TIMES_TOP_N)
    .map((cell) => ({
      weekday: cell.weekday,
      hour: cell.hour,
      avgScore: cell.avgScore,
      postCount: cell.postCount,
      label: formatSlotLabel(cell.weekday, cell.hour),
    }));

  return { cells, suggested };
}

export const analyticsService = {
  async summary(
    organizationId: string,
    query: AnalyticsQuery,
    clientIds: ScopeCustomerIds = 'all'
  ): Promise<AnalyticsSummary> {
    const deadline = Date.now() + ANALYTICS_BUDGET_MS;
    const start = new Date(query.startDate);
    const end = new Date(query.endDate);
    if (end <= start) {
      throw new HttpError(400, 'End date must be after start date');
    }
    if (end.getTime() - start.getTime() > ANALYTICS_MAX_RANGE_DAYS * DAY_MS) {
      throw new HttpError(400, `Range cannot exceed ${ANALYTICS_MAX_RANGE_DAYS} days`);
    }

    const [outcomes, waiting, channelRows, publishedRows, externalPosts, timeZone] =
      await Promise.all([
        analyticsRepository.listOutcomes(organizationId, start, end, clientIds),
        analyticsRepository.countWaiting(organizationId, new Date(), clientIds),
        analyticsRepository.listChannels(organizationId, clientIds),
        analyticsRepository.listPublishedPosts(organizationId, start, end, clientIds),
        analyticsRepository.listExternalPosts(organizationId, start, end, clientIds),
        orgTimeZone(organizationId),
      ]);
    const daily = await sumDailyNumbers(
      channelRows.map((row) => row.id),
      {
        gte: new Date(`${todayIn(timeZone, start)}T00:00:00.000Z`),
        lte: new Date(`${todayIn(timeZone, new Date(end.getTime() - 1))}T00:00:00.000Z`),
      }
    );

    const channels = new Map<string, AnalyticsChannel>(
      channelRows.map((row) => [
        row.id,
        {
          id: row.id,
          name: row.name,
          picture: row.picture,
          providerIdentifier: row.providerIdentifier,
          providerName: providerNameOf(row.providerIdentifier),
          published: 0,
          failed: 0,
          scheduled: 0,
          drafts: 0,
          metrics: emptyMetrics(),
          daily: daily.get(row.id) ?? {},
        },
      ])
    );

    let scheduled = 0;
    let drafts = 0;
    for (const { integrationId, state, _count } of waiting) {
      const channel = channels.get(integrationId);
      if (state === 'DRAFT') {
        drafts += _count._all;
        if (channel) channel.drafts = _count._all;
      } else {
        scheduled += _count._all;
        if (channel) channel.scheduled = _count._all;
      }
    }

    let failed = 0;
    for (const outcome of outcomes) {
      if (outcome.state === 'ERROR') {
        failed += 1;
        const channel = channels.get(outcome.integrationId);
        if (channel) channel.failed += 1;
      }
    }

    // App-published posts (may overlap with Meta history via releaseId).
    const appPostsByRelease = new Map<string, (typeof publishedRows)[number]>();
    for (const row of publishedRows) {
      if (row.releaseId) appPostsByRelease.set(row.releaseId, row);
    }

    // Sync historical posts from Meta for every FB / IG channel is now done in the background worker!
    const metaPosts = externalPosts.map((post) => ({
      channelId: post.integrationId,
      post: {
        id: post.externalId,
        releaseId: post.externalId,
        content: post.caption || '',
        publishDate: post.publishedAt,
        releaseUrl: post.permalink || null,
        thumbnailUrl: post.thumbnailUrl || null,
        extra: (post.extraMetrics ?? null) as PostExtraMetrics | null,
        seedMetrics: {
          likes: post.likes,
          views: post.videoViews,
          comments: post.comments,
          shares: post.shares,
          reach: post.reach,
          impressions: post.impressions,
          engagement: post.engagement ?? (post.engagementRate ? Number(post.engagementRate) : null),
          saved: post.saves,
          clicks: post.clicks,
        },
      },
    }));

    // Merge: Meta history + any app-only published posts without a Meta match.
    type MergedSource = {
      id: string;
      releaseId: string | null;
      content: string;
      publishDate: Date;
      releaseUrl: string | null;
      thumbnailUrl: string | null;
      channelId: string;
      providerIdentifier: string;
      accessToken: string;
      seedMetrics: AnalyticsPostMetrics;
      extra: PostExtraMetrics | null;
    };

    const merged = new Map<string, MergedSource>();

    for (const { channelId, post } of metaPosts) {
      const channel = channelRows.find((row) => row.id === channelId);
      if (!channel) continue;
      const app = appPostsByRelease.get(post.releaseId);
      merged.set(post.releaseId, {
        id: app?.id ?? `meta:${post.releaseId}`,
        releaseId: post.releaseId,
        content: post.content || app?.content || '',
        publishDate: post.publishDate,
        releaseUrl: post.releaseUrl ?? app?.releaseUrl ?? null,
        thumbnailUrl: post.thumbnailUrl ?? thumbnailFromMedia(app?.media) ?? null,
        channelId,
        providerIdentifier: channel.providerIdentifier,
        accessToken: channel.accessToken,
        seedMetrics: post.seedMetrics,
        extra: post.extra,
      });
    }

    for (const row of publishedRows) {
      if (row.releaseId && merged.has(row.releaseId)) continue;
      const key = row.releaseId ?? `app:${row.id}`;
      if (merged.has(key)) continue;
      merged.set(key, {
        id: row.id,
        releaseId: row.releaseId,
        content: row.content,
        publishDate: row.publishDate,
        releaseUrl: row.releaseUrl,
        thumbnailUrl: thumbnailFromMedia(row.media),
        channelId: row.integration.id,
        providerIdentifier: row.integration.providerIdentifier,
        accessToken: row.integration.accessToken,
        seedMetrics: emptyMetrics(),
        extra: null,
      });
    }

    const mergedList = [...merged.values()].sort(
      (a, b) => b.publishDate.getTime() - a.publishDate.getTime()
    );

    // Background worker populates all metrics, so we no longer do live graph enrichments here!
    const enrichedById = new Map<string, { metrics: AnalyticsPostMetrics; unavailable: boolean }>();

    const posts: AnalyticsPost[] = mergedList.map((row) => {
      const extra = enrichedById.get(row.id);
      const mergedMetrics = extra?.metrics ?? row.seedMetrics;
      const hasAny = Object.values(mergedMetrics).some((value) => value !== null);
      const channelRow = channelRows.find((entry) => entry.id === row.channelId);
      return {
        id: row.id,
        content: row.content,
        publishDate: row.publishDate.toISOString(),
        releaseUrl: row.releaseUrl,
        thumbnailUrl: row.thumbnailUrl,
        channel: {
          id: row.channelId,
          name: channelRow?.name ?? 'Channel',
          picture: channelRow?.picture ?? null,
          providerIdentifier: row.providerIdentifier,
          providerName: providerNameOf(row.providerIdentifier),
        },
        metrics: mergedMetrics,
        extra: row.extra,
        metricsUnavailable: Boolean(extra?.unavailable && !hasAny),
      };
    });

    // Reset published counts from synced Meta + app posts in range.
    for (const channel of channels.values()) {
      channel.published = 0;
      channel.metrics = emptyMetrics();
    }
    for (const post of posts) {
      const channel = channels.get(post.channel.id);
      if (!channel) continue;
      channel.published += 1;
      channel.metrics = {
        likes: addMetric(channel.metrics.likes, post.metrics.likes),
        views: addMetric(channel.metrics.views, post.metrics.views),
        comments: addMetric(channel.metrics.comments, post.metrics.comments),
        shares: addMetric(channel.metrics.shares, post.metrics.shares),
        reach: addMetric(channel.metrics.reach, post.metrics.reach),
        impressions: addMetric(channel.metrics.impressions, post.metrics.impressions),
        engagement: addMetric(channel.metrics.engagement, post.metrics.engagement),
        saved: addMetric(channel.metrics.saved, post.metrics.saved),
        clicks: addMetric(channel.metrics.clicks, post.metrics.clicks),
      };
    }

    const published = [...channels.values()].reduce((sum, channel) => sum + channel.published, 0);
    const attempted = published + failed;

    const activity = [
      ...outcomes
        .filter((outcome) => outcome.state === 'ERROR')
        .map((outcome) => ({
          date: outcome.publishDate.toISOString(),
          outcome: 'error' as const,
          channelId: outcome.integrationId,
        })),
      ...mergedList.map((row) => ({
        date: row.publishDate.toISOString(),
        outcome: 'published' as const,
        channelId: row.channelId,
      })),
    ].sort((a, b) => a.date.localeCompare(b.date));

    return {
      totals: { published, failed, scheduled, drafts },
      successRate: attempted > 0 ? Math.round((published / attempted) * 100) : null,
      channels: [...channels.values()].sort(
        (a, b) => b.published + b.failed - (a.published + a.failed)
      ),
      activity,
      posts,
    };
  },

  /**
   * Weekday × hour heatmap from stored Meta history (`SocialExternalPost`).
   * Score per post = likes + comments + reach; cell value = mean score.
   */
  async bestTimes(
    organizationId: string,
    query: BestTimesQuery,
    clientIds: ScopeCustomerIds = 'all'
  ): Promise<BestTimesResult> {
    const integration = await analyticsRepository.findScopedIntegration(
      organizationId,
      query.integrationId,
      clientIds
    );
    if (!integration) {
      throw new HttpError(404, 'Channel not found');
    }

    const since = new Date(Date.now() - BEST_TIMES_LOOKBACK_DAYS * DAY_MS);
    const posts = await analyticsRepository.listExternalPostsForBestTimes(integration.id, since);
    const { cells, suggested } = aggregateBestTimes(posts, query.timeZone);

    return {
      integrationId: integration.id,
      channelName: integration.name,
      providerIdentifier: integration.providerIdentifier,
      timeZone: query.timeZone,
      lookbackDays: BEST_TIMES_LOOKBACK_DAYS,
      postCount: posts.length,
      cells,
      suggested,
    };
  },
};
