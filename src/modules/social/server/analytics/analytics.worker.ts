import 'server-only';
import { Worker, type Job } from 'bullmq';
import { createQueueConnection } from '@/shared/lib/queue';
import {
  getAnalyticsQueue,
  closeAnalyticsQueue,
  ANALYTICS_JOB,
  ANALYTICS_QUEUE_NAME,
  type AnalyticsSyncJobData,
} from './analytics.queue';
import { prisma } from '@/shared/lib/prisma';
import {
  GraphApiError,
  graphCollectAll,
  graphGet,
  graphGetAll,
  type GraphConfig,
  type GraphList,
} from '../integrations/providers/meta/graph-client';
import {
  softParseGraph,
  softParseGraphList,
} from '../integrations/providers/meta/graph-soft-parse';
import { getServerEnv } from '@/shared/lib/env';
import { decrypt } from '@/shared/lib/crypto';
import { integrationRepository } from '../integrations/integration.repository';
import {
  competitorDiscoveryMediaSchema,
  competitorDiscoveryResponseSchema,
  type CompetitorDiscoveryMedia,
} from './analytics.graph.schema';
import {
  averageEngagementRate,
  competitorMediaToJson,
  type CompetitorMediaItem,
} from './competitor-media';
import { competitorHandle, competitorService } from './competitor.service';

import { INSIGHTS_KIND } from '../../config/daily-metrics';
import { fetchAccountInsightsDetailed, fetchAudienceDemographics } from './account-insights';
import { mergedExtra } from './extra-metrics';
import { graphErrorText, stopsSync } from './insight-rows';
import { saveMetaAccess } from './meta-access';
import { fetchPostMetrics } from './post-metrics';
import { syncLinkedIn } from './linkedin-sync';
import type { ProviderSync, ProviderSyncKind } from './provider-sync';
import { syncYouTube } from './youtube-sync';
import { backfillInboxContactNames } from '../inbox/inbox.service';

/** A rate limit that holds for every channel, not only for the one that was asked. */
function limitsEveryChannel(error: unknown): boolean {
  return error instanceof GraphApiError && error.isRateLimitError && !error.isAccountLimitError;
}

/** Rethrow rate limits so BullMQ exponential backoff retries the job. One busy account doesn't stop the others. */
function rethrowIfRetryable(error: unknown): void {
  if (limitsEveryChannel(error)) throw error;
}

/**
 * An unapproved Meta permission is an App Review item, not a bug, and it repeats for every
 * affected integration on every run — log one line so the real failures stay readable.
 * Anything else keeps its stack.
 */
function logGraphFailure(context: string, error: unknown): void {
  if (error instanceof GraphApiError && error.isPermissionError) {
    console.warn(
      `[analytics-worker] ${context}: Meta permission not granted (code ${error.code}) — ${error.message}`
    );
    return;
  }
  console.error(`[analytics-worker] ${context}`, error);
}

const SYNC_POSTS_EVERY_MS = 2 * 60 * 60 * 1000;
const SYNC_POST_METRICS_EVERY_MS = 6 * 60 * 60 * 1000;
const CAPTURE_STORIES_EVERY_MS = 4 * 60 * 60 * 1000;
const SYNC_DAILY_INSIGHTS_EVERY_MS = 24 * 60 * 60 * 1000;
const BACKFILL_DAYS = 90;
const BACKFILL_KIND = 'backfill';
/** Meta builds the audience once a day, so "Sync now" pressed again doesn't ask again. */
const AUDIENCE_FRESH_MS = 12 * 60 * 60 * 1000;
const STORY_LIFE_MS = 24 * 60 * 60 * 1000;
const BACKFILL_PAGE_LIMIT = 50;
/** ~90 days of media for busy accounts (50 × 40). */
const BACKFILL_MAX_PAGES = 40;
/** Nested business_discovery.media pages (~25 items each). */
const COMPETITOR_MEDIA_MAX_PAGES = 2;
const COMPETITOR_MEDIA_PAGE_LIMIT = 25;
const CONCURRENCY = 3;

const COMPETITOR_MEDIA_FIELDS =
  'id,caption,like_count,comments_count,media_type,permalink,timestamp,media_url,thumbnail_url';

interface IgMediaItem {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp: string;
  like_count?: number;
  comments_count?: number;
}

interface FbPagePost {
  id: string;
  message?: string;
  created_time: string;
  permalink_url?: string;
  full_picture?: string;
  comments?: { summary?: { total_count?: number } };
  reactions?: { summary?: { total_count?: number } };
}

type BackfillJobData = { integrationId?: string };

function getGraphConfig(): GraphConfig {
  return {
    version: getServerEnv().META_GRAPH_VERSION,
    appSecret: getServerEnv().META_APP_SECRET,
  };
}

const META_PROVIDERS = ['facebook', 'instagram'] as const;

/**
 * Channels worth a Graph call. `disabled` is off by the operator's choice; `refreshNeeded` means
 * the token is dead until someone reconnects, so calling Graph for it can only fail with code 190
 * and burn the app's shared rate limit. Reconnecting clears the flag
 * (`integrationRepository.updateTokens`), so these channels resume syncing on their own.
 */
const SYNCABLE_INTEGRATION = { deletedAt: null, disabled: false, refreshNeeded: false } as const;

function utcDateOnly(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

async function markBackfillRun(
  integration: { id: string; organizationId: string },
  patch: {
    lastError?: string | null;
    failures?: number;
    backfillDoneAt?: Date | null;
    cursor?: string | null;
  }
): Promise<void> {
  const now = new Date();
  await prisma.socialSyncState.upsert({
    where: {
      integrationId_kind: { integrationId: integration.id, kind: BACKFILL_KIND },
    },
    update: {
      lastRunAt: now,
      ...(patch.lastError === undefined ? {} : { lastError: patch.lastError }),
      ...(patch.failures === undefined ? {} : { failures: patch.failures }),
      ...(patch.backfillDoneAt === undefined ? {} : { backfillDoneAt: patch.backfillDoneAt }),
      ...(patch.cursor === undefined ? {} : { cursor: patch.cursor }),
      ...(patch.backfillDoneAt ? { lastSuccessAt: now } : {}),
    },
    create: {
      organizationId: integration.organizationId,
      integrationId: integration.id,
      kind: BACKFILL_KIND,
      lastRunAt: now,
      lastSuccessAt: patch.backfillDoneAt ?? null,
      lastError: patch.lastError ?? null,
      failures: patch.failures ?? 0,
      backfillDoneAt: patch.backfillDoneAt ?? null,
      cursor: patch.cursor ?? null,
    },
  });
}

async function syncPosts({ organizationId }: AnalyticsSyncJobData) {
  console.log('[analytics-worker] Syncing posts (external posts + basic counts)...');
  const integrations = await prisma.socialIntegration.findMany({
    where: {
      organizationId,
      providerIdentifier: { in: [...META_PROVIDERS] },
      ...SYNCABLE_INTEGRATION,
    },
  });
  const config = getGraphConfig();

  for (const integration of integrations) {
    if (!integration.internalId) continue;
    try {
      const token = decrypt(integration.accessToken);
      if (integration.providerIdentifier === 'instagram') {
        const mediaItems = await graphGetAll<{
          id: string;
          caption?: string;
          media_type?: string;
          media_url?: string;
          thumbnail_url?: string;
          permalink?: string;
          timestamp: string;
          like_count?: number;
          comments_count?: number;
        }>(config, `${integration.internalId}/media`, token, {
          fields:
            'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count',
          limit: 50,
        });
        for (const media of mediaItems) {
          // Reels/videos: media_url is the .mp4, so prefer thumbnail_url for the card image.
          // Instagram CDN links expire, so refresh the stored link on every sync.
          const thumbnailUrl = media.thumbnail_url || media.media_url || null;
          await prisma.socialExternalPost.upsert({
            where: {
              integrationId_externalId: { integrationId: integration.id, externalId: media.id },
            },
            update: {
              likes: media.like_count || 0,
              comments: media.comments_count || 0,
              caption: media.caption || null,
              thumbnailUrl,
            },
            create: {
              integrationId: integration.id,
              externalId: media.id,
              type: (media.media_type || 'post').toLowerCase(),
              caption: media.caption || null,
              permalink: media.permalink || null,
              thumbnailUrl,
              publishedAt: new Date(media.timestamp),
              likes: media.like_count || 0,
              comments: media.comments_count || 0,
            },
          });
        }
        continue;
      }

      const posts = await graphGetAll<{
        id: string;
        message?: string;
        created_time: string;
        permalink_url?: string;
        full_picture?: string;
        comments?: { summary?: { total_count?: number } };
        reactions?: { summary?: { total_count?: number } };
      }>(config, `${integration.internalId}/published_posts`, token, {
        fields:
          'id,message,created_time,permalink_url,full_picture,comments.summary(true),reactions.summary(true)',
        limit: 50,
      });
      for (const post of posts) {
        await prisma.socialExternalPost.upsert({
          where: {
            integrationId_externalId: { integrationId: integration.id, externalId: post.id },
          },
          update: {
            likes: post.reactions?.summary?.total_count || 0,
            comments: post.comments?.summary?.total_count || 0,
            caption: post.message || null,
          },
          create: {
            integrationId: integration.id,
            externalId: post.id,
            type: 'post',
            caption: post.message || null,
            permalink: post.permalink_url || null,
            thumbnailUrl: post.full_picture || null,
            publishedAt: new Date(post.created_time),
            likes: post.reactions?.summary?.total_count || 0,
            comments: post.comments?.summary?.total_count || 0,
          },
        });
      }
    } catch (e) {
      if (e instanceof GraphApiError && e.isAuthError) {
        await integrationRepository.markRefreshNeeded(integration.id);
        console.warn(
          `[analytics-worker] Token invalid for integration ${integration.id}; marked refreshNeeded`
        );
        continue;
      }
      rethrowIfRetryable(e);
      logGraphFailure(`Failed syncing posts for integration ${integration.id}`, e);
    }
  }
}

async function syncPostMetrics({ organizationId }: AnalyticsSyncJobData) {
  console.log('[analytics-worker] Syncing post metrics (reach, impressions, saves)...');
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  // Find external posts from the last 30 days
  const recentPosts = await prisma.socialExternalPost.findMany({
    where: {
      publishedAt: { gte: thirtyDaysAgo },
    },
  });

  const integrationIds = Array.from(new Set(recentPosts.map((p) => p.integrationId)));
  const integrations = await prisma.socialIntegration.findMany({
    where: {
      organizationId,
      id: { in: integrationIds },
      // Posts of other platforms are stored in the same table by their own sync.
      providerIdentifier: { in: [...META_PROVIDERS] },
      ...SYNCABLE_INTEGRATION,
    },
    select: { id: true, providerIdentifier: true, accessToken: true },
  });
  const integrationMap = new Map<string, any>(integrations.map((i: any) => [i.id, i]));

  const explained = new Set<string>();
  const limited = new Set<string>();

  for (const post of recentPosts) {
    const integration = integrationMap.get(post.integrationId);
    if (!integration || limited.has(integration.id)) continue;
    // Meta drops a story's numbers after a day; captureStories saved the last ones.
    const isStory = post.type === 'story';
    if (isStory && post.publishedAt.getTime() < Date.now() - STORY_LIFE_MS) continue;

    try {
      const { metrics, extra, unavailable, error } = await fetchPostMetrics(
        integration.providerIdentifier,
        post.externalId,
        integration.accessToken,
        isStory ? 'STORY' : undefined
      );
      // The reason is mostly the same for all posts of a channel, so it is logged once.
      if (error && !explained.has(`${integration.id} ${error}`)) {
        explained.add(`${integration.id} ${error}`);
        console.warn(`[analytics-worker] Post numbers of ${integration.id} incomplete: ${error}`);
      }

      if (!unavailable) {
        await prisma.socialExternalPost.update({
          where: { id: post.id },
          data: {
            likes: metrics.likes ?? post.likes,
            comments: metrics.comments ?? post.comments,
            shares: metrics.shares ?? post.shares,
            saves: metrics.saved ?? post.saves,
            reach: metrics.reach ?? post.reach,
            impressions: metrics.impressions ?? post.impressions,
            videoViews: metrics.views ?? post.videoViews,
            engagement: metrics.engagement ?? post.engagement,
            clicks: metrics.clicks ?? post.clicks,
            extraMetrics: mergedExtra(post.extraMetrics, extra),
            metricsAt: new Date(),
          },
        });
      }
    } catch (e) {
      if (e instanceof GraphApiError && e.isAuthError) {
        await integrationRepository.markRefreshNeeded(integration.id);
        console.warn(
          `[analytics-worker] Token invalid for integration ${integration.id}; marked refreshNeeded`
        );
        continue;
      }
      rethrowIfRetryable(e);
      if (e instanceof GraphApiError && e.isAccountLimitError) limited.add(integration.id);
      logGraphFailure(`Failed syncing metrics for post ${post.id}`, e);
    }
  }
}

async function captureStories() {
  console.log('[analytics-worker] Capturing live stories...');
  const integrations = await prisma.socialIntegration.findMany({
    where: { providerIdentifier: 'instagram', ...SYNCABLE_INTEGRATION },
  });
  const config = getGraphConfig();

  for (const integration of integrations) {
    if (!integration.internalId) continue;
    try {
      const token = decrypt(integration.accessToken);
      // Live stories only — Meta drops them ~24h; capture on the 4h cadence.
      const stories = await graphGetAll<IgMediaItem>(
        config,
        `${integration.internalId}/stories`,
        token,
        {
          fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp',
          limit: 50,
        },
        { maxPages: 5 }
      );

      for (const story of stories) {
        // Dead tokens and rate limits are thrown to the catch below.
        const { metrics, extra, error } = await fetchPostMetrics(
          'instagram',
          story.id,
          integration.accessToken,
          'STORY'
        );
        if (error) {
          console.warn(`[analytics-worker] Story insights incomplete for ${story.id}: ${error}`);
        }
        const { reach, impressions, comments: replies } = metrics;

        const publishedAt = new Date(story.timestamp);
        if (Number.isNaN(publishedAt.getTime())) continue;

        const where = {
          integrationId_externalId: { integrationId: integration.id, externalId: story.id },
        };
        const saved = await prisma.socialExternalPost.findUnique({
          where,
          select: { extraMetrics: true },
        });
        const extraMetrics = mergedExtra(saved?.extraMetrics, extra);

        await prisma.socialExternalPost.upsert({
          where,
          update: {
            caption: story.caption || null,
            permalink: story.permalink || null,
            thumbnailUrl: story.thumbnail_url || story.media_url || null,
            // What an earlier run got stays when Meta doesn't answer this time.
            comments: replies ?? undefined,
            reach: reach ?? undefined,
            impressions: impressions ?? undefined,
            extraMetrics,
            metricsAt: new Date(),
          },
          create: {
            integrationId: integration.id,
            externalId: story.id,
            type: 'story',
            caption: story.caption || null,
            permalink: story.permalink || null,
            thumbnailUrl: story.thumbnail_url || story.media_url || null,
            publishedAt,
            comments: replies,
            reach,
            impressions,
            extraMetrics,
            metricsAt: new Date(),
          },
        });
      }
    } catch (e) {
      if (e instanceof GraphApiError && e.isAuthError) {
        await integrationRepository.markRefreshNeeded(integration.id);
        console.warn(
          `[analytics-worker] Token invalid for integration ${integration.id}; marked refreshNeeded`
        );
        continue;
      }
      rethrowIfRetryable(e);
      logGraphFailure(`Failed capturing stories for integration ${integration.id}`, e);
    }
  }
}

async function applyPostMetrics(
  providerIdentifier: string,
  externalId: string,
  encryptedAccessToken: string,
  postId: string,
  seed: { likes?: number | null; comments?: number | null; extraMetrics?: unknown }
): Promise<void> {
  const { metrics, extra, unavailable } = await fetchPostMetrics(
    providerIdentifier,
    externalId,
    encryptedAccessToken
  );
  if (unavailable) return;
  await prisma.socialExternalPost.update({
    where: { id: postId },
    data: {
      likes: metrics.likes ?? seed.likes ?? null,
      comments: metrics.comments ?? seed.comments ?? null,
      // A number Meta left out this time keeps the saved one.
      shares: metrics.shares ?? undefined,
      saves: metrics.saved ?? undefined,
      reach: metrics.reach ?? undefined,
      impressions: metrics.impressions ?? undefined,
      videoViews: metrics.views ?? undefined,
      engagement: metrics.engagement ?? undefined,
      clicks: metrics.clicks ?? undefined,
      extraMetrics: mergedExtra(seed.extraMetrics, extra),
      metricsAt: new Date(),
    },
  });
}

async function backfillInstagram(
  config: GraphConfig,
  integration: { id: string; internalId: string; accessToken: string },
  token: string,
  since: Date
): Promise<number> {
  // /media has no reliable since filter — page newest-first via graphGetAll, keep ≥ since.
  const mediaItems = await graphGetAll<IgMediaItem>(
    config,
    `${integration.internalId}/media`,
    token,
    {
      fields:
        'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count',
      limit: BACKFILL_PAGE_LIMIT,
    },
    { maxPages: BACKFILL_MAX_PAGES }
  );

  let upserted = 0;
  for (const media of mediaItems) {
    const publishedAt = new Date(media.timestamp);
    if (Number.isNaN(publishedAt.getTime())) continue;
    // Newest-first: once we pass the window, the rest are older.
    if (publishedAt < since) break;

    const row = await prisma.socialExternalPost.upsert({
      where: {
        integrationId_externalId: {
          integrationId: integration.id,
          externalId: media.id,
        },
      },
      update: {
        likes: media.like_count || 0,
        comments: media.comments_count || 0,
        caption: media.caption || null,
        permalink: media.permalink || null,
        thumbnailUrl: media.thumbnail_url || media.media_url || null,
      },
      create: {
        integrationId: integration.id,
        externalId: media.id,
        type: (media.media_type || 'post').toLowerCase(),
        caption: media.caption || null,
        permalink: media.permalink || null,
        thumbnailUrl: media.thumbnail_url || media.media_url || null,
        publishedAt,
        likes: media.like_count || 0,
        comments: media.comments_count || 0,
      },
    });
    upserted += 1;

    try {
      await applyPostMetrics('instagram', media.id, integration.accessToken, row.id, {
        likes: media.like_count,
        comments: media.comments_count,
        extraMetrics: row.extraMetrics,
      });
    } catch (error) {
      if (error instanceof GraphApiError && (error.isAuthError || error.isRateLimitError)) {
        throw error;
      }
    }
  }

  return upserted;
}

async function backfillFacebook(
  config: GraphConfig,
  integration: { id: string; internalId: string; accessToken: string },
  token: string,
  since: Date
): Promise<number> {
  const sinceUnix = Math.floor(since.getTime() / 1000);
  let posts: FbPagePost[];
  try {
    posts = await graphGetAll<FbPagePost>(
      config,
      `${integration.internalId}/published_posts`,
      token,
      {
        fields:
          'id,message,created_time,permalink_url,full_picture,comments.summary(true),reactions.summary(true)',
        limit: BACKFILL_PAGE_LIMIT,
        since: sinceUnix,
      },
      { maxPages: BACKFILL_MAX_PAGES }
    );
  } catch (error) {
    if (error instanceof GraphApiError && (error.isAuthError || error.isRateLimitError)) {
      throw error;
    }
    // Some pages restrict published_posts — fall back to /posts.
    posts = await graphGetAll<FbPagePost>(
      config,
      `${integration.internalId}/posts`,
      token,
      {
        fields:
          'id,message,created_time,permalink_url,full_picture,comments.summary(true),reactions.summary(true)',
        limit: BACKFILL_PAGE_LIMIT,
        since: sinceUnix,
      },
      { maxPages: BACKFILL_MAX_PAGES }
    );
  }

  let upserted = 0;
  for (const post of posts) {
    const publishedAt = new Date(post.created_time);
    if (Number.isNaN(publishedAt.getTime()) || publishedAt < since) continue;

    const likes = post.reactions?.summary?.total_count || 0;
    const comments = post.comments?.summary?.total_count || 0;
    const row = await prisma.socialExternalPost.upsert({
      where: {
        integrationId_externalId: {
          integrationId: integration.id,
          externalId: post.id,
        },
      },
      update: {
        likes,
        comments,
        caption: post.message || null,
        permalink: post.permalink_url || null,
        thumbnailUrl: post.full_picture || null,
      },
      create: {
        integrationId: integration.id,
        externalId: post.id,
        type: 'post',
        caption: post.message || null,
        permalink: post.permalink_url || null,
        thumbnailUrl: post.full_picture || null,
        publishedAt,
        likes,
        comments,
      },
    });
    upserted += 1;

    try {
      await applyPostMetrics('facebook', post.id, integration.accessToken, row.id, {
        likes,
        comments,
        extraMetrics: row.extraMetrics,
      });
    } catch (error) {
      if (error instanceof GraphApiError && (error.isAuthError || error.isRateLimitError)) {
        throw error;
      }
    }
  }

  return upserted;
}

async function backfillIntegration(integrationId: string): Promise<void> {
  const integration = await prisma.socialIntegration.findFirst({
    where: {
      id: integrationId,
      providerIdentifier: { in: [...META_PROVIDERS] },
      deletedAt: null,
    },
  });
  if (!integration?.internalId) return;

  const existing = await prisma.socialSyncState.findUnique({
    where: {
      integrationId_kind: { integrationId: integration.id, kind: BACKFILL_KIND },
    },
  });
  if (existing?.backfillDoneAt) {
    console.log(`[analytics-worker] Backfill already done for ${integration.id}`);
    return;
  }

  const since = new Date(Date.now() - BACKFILL_DAYS * 24 * 60 * 60 * 1000);
  const config = getGraphConfig();

  try {
    await markBackfillRun(integration, { lastError: null, failures: 0 });
    const token = decrypt(integration.accessToken);
    const count =
      integration.providerIdentifier === 'instagram'
        ? await backfillInstagram(config, integration, token, since)
        : await backfillFacebook(config, integration, token, since);

    await markBackfillRun(integration, {
      lastError: null,
      failures: 0,
      backfillDoneAt: new Date(),
      cursor: since.toISOString(),
    });
    console.log(
      `[analytics-worker] Backfill complete for ${integration.id}: ${count} posts (~${BACKFILL_DAYS}d)`
    );
  } catch (e) {
    if (e instanceof GraphApiError && e.isAuthError) {
      await integrationRepository.markRefreshNeeded(integration.id);
      await markBackfillRun(integration, {
        lastError: e.message,
        failures: (existing?.failures ?? 0) + 1,
      });
      console.warn(
        `[analytics-worker] Token invalid during backfill for ${integration.id}; marked refreshNeeded`
      );
      return;
    }
    // Mostly a job of this one channel, so its own limit repeats it too.
    if (e instanceof GraphApiError && e.isRateLimitError) throw e;
    await markBackfillRun(integration, {
      lastError: e instanceof Error ? e.message : String(e),
      failures: (existing?.failures ?? 0) + 1,
    });
    logGraphFailure(`Backfill failed for ${integration.id}`, e);
  }
}

/** First-connect / missing syncState flag: pull ~90 days of media + insights. */
async function runBackfill(data: BackfillJobData = {}): Promise<void> {
  console.log('[analytics-worker] Running channel backfill...');

  if (data.integrationId) {
    await backfillIntegration(data.integrationId);
    return;
  }

  const integrations = await prisma.socialIntegration.findMany({
    where: { providerIdentifier: { in: [...META_PROVIDERS] }, ...SYNCABLE_INTEGRATION },
    select: { id: true },
  });

  for (const integration of integrations) {
    const state = await prisma.socialSyncState.findUnique({
      where: {
        integrationId_kind: { integrationId: integration.id, kind: BACKFILL_KIND },
      },
    });
    if (state?.backfillDoneAt) continue;
    await backfillIntegration(integration.id);
  }
}

async function upsertDailyMetric(
  integrationId: string,
  date: Date,
  metric: string,
  value: number | null | undefined
): Promise<void> {
  if (value === null || value === undefined || !Number.isFinite(value)) return;
  await prisma.socialInsightDaily.upsert({
    where: { integrationId_date_metric: { integrationId, date, metric } },
    update: { value },
    create: { integrationId, date, metric, value },
  });
}

/** Notes how the last read of the daily numbers went. Only that: a failed note must not stop a sync. */
async function markInsightsRun(
  integration: { id: string; organizationId: string },
  result: { hasNumbers: boolean; error?: string }
): Promise<void> {
  const now = new Date();
  // Some numbers and one refused metric is a working channel, so it has no error.
  const lastError = result.hasNumbers ? null : (result.error ?? null);
  const run = {
    lastRunAt: now,
    lastError,
    ...(result.hasNumbers ? { lastSuccessAt: now } : {}),
  };
  await prisma.socialSyncState
    .upsert({
      where: { integrationId_kind: { integrationId: integration.id, kind: INSIGHTS_KIND } },
      update: { ...run, failures: lastError ? { increment: 1 } : 0 },
      create: {
        ...run,
        organizationId: integration.organizationId,
        integrationId: integration.id,
        kind: INSIGHTS_KIND,
        failures: lastError ? 1 : 0,
      },
    })
    .catch((error) => {
      console.warn(`[analytics-worker] Could not note the insights run: ${graphErrorText(error)}`);
    });
}

async function syncDailyInsights({ organizationId }: AnalyticsSyncJobData) {
  console.log(
    '[analytics-worker] Syncing daily insights (followers, reach, views, engagement, follows...)...'
  );
  const integrations = await prisma.socialIntegration.findMany({
    where: {
      organizationId,
      providerIdentifier: { in: [...META_PROVIDERS] },
      ...SYNCABLE_INTEGRATION,
    },
  });
  const config = getGraphConfig();
  const answering: typeof integrations = [];

  for (const integration of integrations) {
    if (!integration.internalId) continue;
    try {
      const token = decrypt(integration.accessToken);
      const today = utcDateOnly();
      const objectId = integration.internalId;
      const provider = integration.providerIdentifier;

      try {
        const fields = provider === 'instagram' ? 'followers_count' : 'followers_count,fan_count';
        const res = await graphGet<{ followers_count?: number; fan_count?: number }>(
          config,
          objectId,
          token,
          { fields }
        );
        await upsertDailyMetric(
          integration.id,
          today,
          'followers',
          res.followers_count ?? res.fan_count
        );
      } catch (error) {
        if (stopsSync(error)) throw error;
        console.warn(
          `[analytics-worker] Followers unavailable for integration ${integration.id}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }

      const { values, errors, refused, stopped } = await fetchAccountInsightsDetailed(
        config,
        provider === 'instagram' ? 'instagram' : 'facebook',
        objectId,
        token,
        'main'
      );
      for (const [metric, value] of Object.entries(values)) {
        await upsertDailyMetric(integration.id, today, metric, value);
      }
      if (stopped) throw stopped;
      const reason = errors.find((error) => error.code === 10 || error.code === 200) ?? errors[0];
      await markInsightsRun(integration, {
        hasNumbers: Object.keys(values).length > 0,
        error: reason?.message,
      });
      if (!refused) answering.push(integration);
    } catch (e) {
      if (e instanceof GraphApiError && e.isAuthError) {
        await integrationRepository.markRefreshNeeded(integration.id);
        await markInsightsRun(integration, { hasNumbers: false, error: graphErrorText(e) });
        console.warn(
          `[analytics-worker] Token invalid for integration ${integration.id}; marked refreshNeeded`
        );
        continue;
      }
      rethrowIfRetryable(e);
      await markInsightsRun(integration, { hasNumbers: false, error: graphErrorText(e) });
      logGraphFailure(`Failed syncing daily insights for integration ${integration.id}`, e);
    }
  }
  await syncMoreInsights(config, answering);
}

/**
 * The further daily numbers, only after every channel has its main ones: they cost more calls, so
 * Meta may stop us here. Then the rest waits for tomorrow; a repeated job would ask for all again.
 */
async function syncMoreInsights(
  config: GraphConfig,
  integrations: {
    id: string;
    organizationId: string;
    providerIdentifier: string;
    internalId: string;
    accessToken: string;
  }[]
): Promise<void> {
  for (const integration of integrations) {
    try {
      const { values, stopped } = await fetchAccountInsightsDetailed(
        config,
        integration.providerIdentifier === 'instagram' ? 'instagram' : 'facebook',
        integration.internalId,
        decrypt(integration.accessToken),
        'more'
      );
      const today = utcDateOnly();
      for (const [metric, value] of Object.entries(values)) {
        await upsertDailyMetric(integration.id, today, metric, value);
      }
      if (Object.keys(values).length > 0) await markInsightsRun(integration, { hasNumbers: true });
      if (stopped) throw stopped;
    } catch (error) {
      console.warn(
        `[analytics-worker] Further numbers of ${integration.id} not read: ${graphErrorText(error)}`
      );
      if (limitsEveryChannel(error)) return;
    }
  }
}

/** Which Meta permissions are missing, for the Audience page. A problem here never repeats the job. */
async function checkPermissions({ organizationId }: AnalyticsSyncJobData) {
  try {
    await saveMetaAccess(
      await prisma.socialIntegration.findMany({
        where: {
          organizationId,
          providerIdentifier: { in: [...META_PROVIDERS] },
          ...SYNCABLE_INTEGRATION,
        },
      })
    );
  } catch (error) {
    console.warn(`[analytics-worker] Permissions not checked: ${graphErrorText(error)}`);
  }
}

/**
 * Who follows each Instagram account, one row per month and breakdown. Runs after the daily numbers;
 * a problem here never repeats or stops the rest of the job, tomorrow's run writes the same rows.
 */
async function syncAudience({ organizationId }: AnalyticsSyncJobData) {
  const integrations = await prisma.socialIntegration.findMany({
    where: { organizationId, providerIdentifier: 'instagram', ...SYNCABLE_INTEGRATION },
  });
  const config = getGraphConfig();
  const today = utcDateOnly();
  const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));

  for (const integration of integrations) {
    if (!integration.internalId) continue;
    try {
      const fresh = await prisma.socialAudienceSnapshot.findFirst({
        where: {
          integrationId: integration.id,
          month,
          fetchedAt: { gte: new Date(Date.now() - AUDIENCE_FRESH_MS) },
        },
        select: { id: true },
      });
      if (fresh) continue;

      const { snapshots, errors } = await fetchAudienceDemographics(
        config,
        integration.internalId,
        decrypt(integration.accessToken)
      );
      for (const { kind, breakdown, rows } of snapshots) {
        const key = { integrationId: integration.id, month, kind, breakdown };
        // Sent along because Prisma leaves @updatedAt out when nothing else changed.
        const data = { rows, fetchedAt: new Date() };
        await prisma.socialAudienceSnapshot.upsert({
          where: { integrationId_month_kind_breakdown: key },
          update: data,
          create: { ...key, ...data },
        });
      }
      if (errors.length > 0) {
        console.warn(
          `[analytics-worker] Audience of ${integration.id} incomplete: ${errors[0].metric}: ${errors[0].message}`
        );
      }
    } catch (error) {
      // A dead token was marked by the daily numbers already.
      console.warn(
        `[analytics-worker] Audience of ${integration.id} not read: ${graphErrorText(error)}`
      );
      if (limitsEveryChannel(error)) return;
    }
  }
}

function mapDiscoveryMedia(rows: CompetitorDiscoveryMedia[]): CompetitorMediaItem[] {
  return rows.map((row) => ({
    id: row.id,
    caption: row.caption ?? null,
    likeCount: row.like_count,
    commentsCount: row.comments_count,
    mediaType: (row.media_type || 'IMAGE').toUpperCase(),
    permalink: row.permalink ?? null,
    timestamp: row.timestamp ?? '',
    thumbnailUrl: row.thumbnail_url ?? row.media_url ?? null,
  }));
}

async function syncCompetitors({ organizationId }: AnalyticsSyncJobData) {
  console.log('[analytics-worker] Syncing competitor stats + recent media...');
  const competitors = await prisma.socialCompetitor.findMany({ where: { organizationId } });

  if (competitors.length === 0) return;

  const config = getGraphConfig();

  for (const comp of competitors) {
    try {
      const integration = await competitorService.syncChannel(comp.organizationId, comp.customerId);
      if (!integration) {
        console.warn(
          `[analytics-worker] No working Instagram channel to look up competitor ${comp.id}`
        );
        continue;
      }

      const token = decrypt(integration.accessToken);
      const username = competitorHandle(comp.externalId).replace(/[^a-zA-Z0-9._]/g, '');
      if (!username) {
        console.warn(`[analytics-worker] Skipping competitor ${comp.name}: empty username`);
        continue;
      }

      // Nested media cannot use graphGetAll path-style; first page comes from field expansion,
      // then graphCollectAll follows paging.next (same helper as graphGetAll).
      const mediaEdge = `media.limit(${COMPETITOR_MEDIA_PAGE_LIMIT}){${COMPETITOR_MEDIA_FIELDS}}`;
      const raw = await graphGet<unknown>(config, `${integration.internalId}`, token, {
        fields: `business_discovery.username(${username}){followers_count,media_count,${mediaEdge}}`,
      });

      const res = softParseGraph(
        competitorDiscoveryResponseSchema,
        raw,
        `competitors.discovery:${username}`,
        { business_discovery: undefined }
      );

      const discovery = res.business_discovery;
      if (!discovery) continue;

      const firstMediaPage: GraphList<unknown> = {
        data: discovery.media?.data ?? [],
        paging: discovery.media?.paging,
      };
      const rawMedia = await graphCollectAll(config, token, firstMediaPage, {
        maxPages: COMPETITOR_MEDIA_MAX_PAGES,
      });
      const parsedMedia = softParseGraphList(
        competitorDiscoveryMediaSchema,
        rawMedia,
        `competitors.media:${username}`
      );
      const recentMedia = mapDiscoveryMedia(parsedMedia);
      const followers = discovery.followers_count;

      await prisma.competitorSnapshot.create({
        data: {
          competitorId: comp.id,
          followers,
          postsCount: discovery.media_count,
          engagementRate: averageEngagementRate(recentMedia, followers),
          recentMedia: competitorMediaToJson(recentMedia),
        },
      });
    } catch (e) {
      rethrowIfRetryable(e);
      logGraphFailure(`Failed syncing competitor ${comp.name}`, e);
    }
  }
}

/** Platforms other than Meta, each with a module of its own. */
const PROVIDER_SYNCS: readonly ProviderSync[] = [syncYouTube, syncLinkedIn];

const SYNC_KIND_BY_JOB: Record<string, ProviderSyncKind> = {
  [ANALYTICS_JOB.syncPosts]: 'posts',
  [ANALYTICS_JOB.syncPostMetrics]: 'post-metrics',
  [ANALYTICS_JOB.syncDailyInsights]: 'daily-numbers',
};

/** One platform never holds up another, and an error here does not run the Meta sync again. */
async function syncOtherProviders(kind: ProviderSyncKind, data: AnalyticsSyncJobData) {
  for (const sync of PROVIDER_SYNCS) {
    try {
      await sync(kind, data);
    } catch (error) {
      console.error(`[analytics-worker] ${sync.name} (${kind}) failed`, error);
    }
  }
}

/**
 * The Meta sync, then the same job for the other platforms. When Meta fails, the queue runs the job
 * again; the others already had their turn the first time.
 */
export async function processJob(
  job: Pick<Job, 'name' | 'data'> & Partial<Pick<Job, 'attemptsMade'>>
): Promise<unknown> {
  const kind = SYNC_KIND_BY_JOB[job.name];
  try {
    return await processMetaJob(job);
  } finally {
    if (kind && !job.attemptsMade) {
      await syncOtherProviders(kind, (job.data ?? {}) as AnalyticsSyncJobData);
    }
  }
}

function processMetaJob(job: Pick<Job, 'name' | 'data'>): Promise<unknown> {
  const data = (job.data ?? {}) as AnalyticsSyncJobData;
  switch (job.name) {
    case ANALYTICS_JOB.syncPosts:
      return syncPosts(data);
    case ANALYTICS_JOB.syncPostMetrics:
      return syncPostMetrics(data);
    case ANALYTICS_JOB.captureStories:
      return captureStories();
    case ANALYTICS_JOB.syncDailyInsights:
      return syncDailyInsights(data)
        .then(() => syncAudience(data))
        .then(() => checkPermissions(data))
        .then(() => syncCompetitors(data));
    case ANALYTICS_JOB.backfill:
      return runBackfill((job.data ?? {}) as BackfillJobData);
    case ANALYTICS_JOB.inboxNamesBackfill:
      return backfillInboxContactNames();
    default:
      throw new Error(`Unknown job "${job.name}"`);
  }
}

export async function startAnalyticsWorker(): Promise<{ close(): Promise<void> }> {
  const queue = getAnalyticsQueue();
  await queue.upsertJobScheduler(
    ANALYTICS_JOB.syncPosts,
    { every: SYNC_POSTS_EVERY_MS },
    { name: ANALYTICS_JOB.syncPosts }
  );
  await queue.upsertJobScheduler(
    ANALYTICS_JOB.syncPostMetrics,
    { every: SYNC_POST_METRICS_EVERY_MS },
    { name: ANALYTICS_JOB.syncPostMetrics }
  );
  await queue.upsertJobScheduler(
    ANALYTICS_JOB.captureStories,
    { every: CAPTURE_STORIES_EVERY_MS },
    { name: ANALYTICS_JOB.captureStories }
  );
  // Ideally this is cron-based at 03:00, but an interval scheduler is a good fallback
  await queue.upsertJobScheduler(
    ANALYTICS_JOB.syncDailyInsights,
    { every: SYNC_DAILY_INSIGHTS_EVERY_MS },
    { name: ANALYTICS_JOB.syncDailyInsights }
  );

  // Catch Meta channels connected before backfill existed (or mid-flight failures).
  void queue
    .add(
      ANALYTICS_JOB.backfill,
      {} satisfies BackfillJobData,
      // BullMQ rejects custom ids that contain `:`.
      { jobId: 'meta.backfill-scan', removeOnComplete: true, removeOnFail: true }
    )
    .catch((error) => {
      // Duplicate jobId while a prior scan is still queued/active is expected on restart.
      console.warn('[analytics-worker] Could not enqueue backfill scan', error);
    });

  const worker = new Worker(ANALYTICS_QUEUE_NAME, processJob, {
    connection: createQueueConnection(),
    concurrency: CONCURRENCY,
  });

  worker.on('completed', (job, result) => {
    console.log(`[analytics-worker] ${job.name} completed`);
  });
  worker.on('failed', (job, error) => {
    console.error(`[analytics-worker] ${job?.name} failed: ${error.message}`);
  });

  return {
    async close() {
      await worker.close();
      await closeAnalyticsQueue();
    },
  };
}
