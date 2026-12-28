import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { ProviderError } from '../integrations/core/provider.errors';
import { cleanChannelName, integrationRepository } from '../integrations/integration.repository';
import { integrationService } from '../integrations/integration.service';
import { YouTubeProvider } from '../integrations/providers/google/google.provider';
import {
  fetchYouTubeChannel,
  fetchYouTubeVideos,
  YOUTUBE_IDS_PER_REQUEST,
  YouTubeApiError,
  youtubeCount,
  type YouTubeChannel,
  type YouTubeVideoStatistics,
} from '../integrations/providers/google/youtube-api';
import type { AnalyticsSyncJobData } from './analytics.queue';
import { findSyncableChannels, type ProviderSync, type ProviderSyncKind } from './provider-sync';

const PROVIDER = 'youtube';
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Google wants the data gone within 7 days after somebody takes their permission back. The login
 * was still fine at the last good sync or check, so counting from there is always in time.
 */
const DELETE_AFTER_DAYS = 6;
/** Longer without a sync, and the views in between cannot be put on one day any more. */
const MAX_DAYS_BETWEEN_SYNCS = 2;

/** `SocialSyncState.kind` per job. */
const STATE_KIND: Record<ProviderSyncKind, string> = {
  posts: 'youtube-posts',
  'post-metrics': 'youtube-post-metrics',
  'daily-numbers': 'youtube-daily',
};
/** When the login of a paused channel was last found to work. Its numbers are not synced. */
const LOGIN_STATE_KIND = 'youtube-login';
const STATE_KINDS = [...Object.values(STATE_KIND), LOGIN_STATE_KIND];

/** Text for `SocialSyncState.cursor`, or undefined to leave it as it is. */
type ChannelSync = (channel: SocialIntegration, accessToken: string) => Promise<string | undefined>;

function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

async function saveState(
  channel: Pick<SocialIntegration, 'id' | 'organizationId'>,
  kind: string,
  result: { cursor?: string } | { error: string }
): Promise<void> {
  const now = new Date();
  const failed = 'error' in result;
  const data = failed
    ? { lastRunAt: now, lastError: result.error }
    : { lastRunAt: now, lastSuccessAt: now, lastError: null, failures: 0, cursor: result.cursor };
  await prisma.socialSyncState.upsert({
    where: { integrationId_kind: { integrationId: channel.id, kind } },
    update: { ...data, ...(failed ? { failures: { increment: 1 } } : {}) },
    create: {
      organizationId: channel.organizationId,
      integrationId: channel.id,
      kind,
      ...data,
      failures: failed ? 1 : 0,
    },
  });
}

/*
 * Videos. Only the numbers come from YouTube. Text, date and link are our own post, so nothing of
 * YouTube's is stored that would have to be refreshed or deleted after 30 days.
 */

type OwnPost = { content: string; publishDate: Date; releaseId: string; releaseUrl: string | null };

async function findPublishedVideos(integrationId: string, take?: number): Promise<OwnPost[]> {
  const posts = await prisma.socialPost.findMany({
    where: {
      integrationId,
      state: 'PUBLISHED',
      parentPostId: null,
      deletedAt: null,
      releaseId: { not: null },
    },
    select: { content: true, publishDate: true, releaseId: true, releaseUrl: true },
    orderBy: { publishDate: 'desc' },
    take,
  });
  return posts.flatMap((post) => (post.releaseId ? [{ ...post, releaseId: post.releaseId }] : []));
}

async function saveVideo(
  integrationId: string,
  post: OwnPost,
  { statistics }: YouTubeVideoStatistics
): Promise<void> {
  const likes = youtubeCount(statistics?.likeCount);
  const comments = youtubeCount(statistics?.commentCount);
  const interactions = [likes, comments].filter((value) => value !== null);
  // YouTube has no reach, shares or saves here, so those columns stay empty.
  const numbers = {
    videoViews: youtubeCount(statistics?.viewCount),
    likes,
    comments,
    engagement: interactions.length > 0 ? interactions.reduce((sum, value) => sum + value) : null,
    metricsAt: new Date(),
  };
  await prisma.socialExternalPost.upsert({
    where: { integrationId_externalId: { integrationId, externalId: post.releaseId } },
    update: numbers,
    create: {
      integrationId,
      externalId: post.releaseId,
      type: 'video',
      caption: post.content || null,
      permalink: post.releaseUrl,
      thumbnailUrl: `https://i.ytimg.com/vi/${encodeURIComponent(post.releaseId)}/hqdefault.jpg`,
      publishedAt: post.publishDate,
      ...numbers,
    },
  });
}

/** Views, likes and comments of the videos that were published from here, newest first. */
async function syncVideos(channel: SocialIntegration, accessToken: string, take?: number) {
  const posts = await findPublishedVideos(channel.id, take);
  for (let start = 0; start < posts.length; start += YOUTUBE_IDS_PER_REQUEST) {
    const batch = posts.slice(start, start + YOUTUBE_IDS_PER_REQUEST);
    const videos = await fetchYouTubeVideos(
      batch.map((post) => post.releaseId),
      accessToken
    );
    const videoById = new Map(videos.map((video) => [video.id, video]));
    for (const post of batch) {
      const video = videoById.get(post.releaseId);
      if (video) await saveVideo(channel.id, post, video);
    }
    // Deleted on YouTube, so its numbers go too.
    const gone = batch.map((post) => post.releaseId).filter((id) => !videoById.has(id));
    if (gone.length > 0) {
      await prisma.socialExternalPost.deleteMany({
        where: { integrationId: channel.id, externalId: { in: gone } },
      });
    }
  }
}

/*
 * Channel. YouTube only gives the views of all time, so a day's views are the difference with the
 * day before. The totals wait in the cursor; as a daily value they would be added up by reports.
 */

interface ViewsCursor {
  day: string;
  /** Total when that day began, as far as we know. */
  before: number | null;
  /** Total at the last sync of that day. */
  views: number;
  videos: number | null;
}

function readCursor(text: string | null | undefined): ViewsCursor | null {
  try {
    const cursor = JSON.parse(text ?? 'null') as ViewsCursor | null;
    return cursor && typeof cursor.day === 'string' && typeof cursor.views === 'number'
      ? cursor
      : null;
  } catch {
    return null;
  }
}

/** `gained` is null when there is no day before to compare with. */
export function viewsOfDay(
  last: ViewsCursor | null,
  day: string,
  views: number
): { before: number | null; gained: number | null } {
  let before: number | null = null;
  if (last?.day === day) before = last.before;
  else if (last && Date.parse(day) - Date.parse(last.day) <= MAX_DAYS_BETWEEN_SYNCS * DAY_MS) {
    before = last.views;
  }
  // YouTube takes views back that it does not trust; a day never has less than none.
  return { before, gained: before === null ? null : Math.max(0, views - before) };
}

async function saveDaily(integrationId: string, day: string, metric: string, value: number) {
  const date = new Date(`${day}T00:00:00Z`);
  await prisma.socialInsightDaily.upsert({
    where: { integrationId_date_metric: { integrationId, date, metric } },
    update: { value },
    create: { integrationId, date, metric, value },
  });
}

/** Name and picture come from YouTube and may not get old. */
async function refreshProfile(channel: SocialIntegration, { snippet }: YouTubeChannel) {
  if (!snippet?.title) return;
  const profile = {
    name: cleanChannelName(snippet.title) || snippet.title,
    username: snippet.customUrl ?? null,
    picture: snippet.thumbnails?.default?.url ?? null,
  };
  const changed = Object.entries(profile).some(
    ([key, value]) => channel[key as keyof typeof profile] !== value
  );
  if (changed) {
    await prisma.socialIntegration.update({ where: { id: channel.id }, data: profile });
  }
}

const syncChannel: ChannelSync = async (channel, accessToken) => {
  const found = await fetchYouTubeChannel(channel.internalId, accessToken);
  if (!found) throw new Error('YouTube does not have this channel any more');
  await refreshProfile(channel, found);

  const day = utcDay();
  const { subscriberCount, hiddenSubscriberCount, viewCount, videoCount } = found.statistics ?? {};
  const subscribers = hiddenSubscriberCount ? null : youtubeCount(subscriberCount);
  if (subscribers !== null) await saveDaily(channel.id, day, 'followers', subscribers);

  const views = youtubeCount(viewCount);
  if (views === null) return undefined;
  const state = await prisma.socialSyncState.findUnique({
    where: {
      integrationId_kind: { integrationId: channel.id, kind: STATE_KIND['daily-numbers'] },
    },
    select: { cursor: true },
  });
  const { before, gained } = viewsOfDay(readCursor(state?.cursor), day, views);
  // Views go where the views of Facebook and Instagram are.
  if (gained !== null) await saveDaily(channel.id, day, 'impressions', gained);
  const cursor: ViewsCursor = { day, before, views, videos: youtubeCount(videoCount) };
  return JSON.stringify(cursor);
};

/**
 * Paused channels are not synced, so nothing would notice that somebody took their permission back.
 * Renewing the token asks Google. A refused one is marked by `getAccessToken`, for the clean-up.
 */
async function checkPausedLogins({ organizationId }: AnalyticsSyncJobData): Promise<void> {
  // Without our own keys every login would look refused, and good numbers would be deleted.
  if (!new YouTubeProvider().isConfigured()) return;
  const channels = await prisma.socialIntegration.findMany({
    where: {
      organizationId,
      providerIdentifier: PROVIDER,
      deletedAt: null,
      disabled: true,
      refreshNeeded: false,
      // A token lasts an hour. Before that it would be taken as it is, without asking Google.
      tokenExpiration: { lt: new Date() },
    },
  });
  for (const channel of channels) {
    try {
      await integrationService.getAccessToken(channel);
      await saveState(channel, LOGIN_STATE_KIND, {});
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[youtube-sync] login of paused channel ${channel.id}: ${message}`);
    }
  }
}

/** What YouTube told us about channels whose login stays refused. Our own posts are kept. */
async function deleteRevokedData({ organizationId }: AnalyticsSyncJobData): Promise<void> {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId, providerIdentifier: PROVIDER, refreshNeeded: true, deletedAt: null },
    select: { id: true },
  });
  if (channels.length === 0) return;
  const states = await prisma.socialSyncState.findMany({
    where: { integrationId: { in: channels.map(({ id }) => id) }, kind: { in: STATE_KINDS } },
    select: { integrationId: true, lastSuccessAt: true },
  });
  const cutoff = Date.now() - DELETE_AFTER_DAYS * DAY_MS;
  for (const { id } of channels) {
    const synced = states.filter((state) => state.integrationId === id);
    const recent = synced.some((state) => (state.lastSuccessAt?.getTime() ?? 0) > cutoff);
    if (synced.length === 0 || recent) continue;
    await prisma.$transaction([
      prisma.socialExternalPost.deleteMany({ where: { integrationId: id } }),
      prisma.socialInsightDaily.deleteMany({ where: { integrationId: id } }),
      prisma.socialSyncState.deleteMany({
        where: { integrationId: id, kind: { in: STATE_KINDS } },
      }),
    ]);
    console.log(`[youtube-sync] Deleted the numbers of ${id}: YouTube access was taken back`);
  }
}

/** The newest videos often, all of them a few times a day: one request has 50 videos. */
const SYNCS: Record<ProviderSyncKind, ChannelSync> = {
  posts: async (channel, token) => {
    await syncVideos(channel, token, YOUTUBE_IDS_PER_REQUEST);
    return undefined;
  },
  'post-metrics': async (channel, token) => {
    await syncVideos(channel, token);
    return undefined;
  },
  'daily-numbers': syncChannel,
};

/** One channel that fails never stops the others, except when the app's daily limit is used up. */
export const syncYouTube: ProviderSync = async (kind, data) => {
  if (kind === 'daily-numbers') {
    await checkPausedLogins(data);
    await deleteRevokedData(data);
  }

  const channels = await findSyncableChannels([PROVIDER], data);
  let done = 0;
  for (const channel of channels) {
    try {
      const token = await integrationService.getAccessToken(channel);
      const cursor = await SYNCS[kind](channel, token);
      await saveState(channel, STATE_KIND[kind], { cursor });
      done += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof YouTubeApiError || error instanceof ProviderError) {
        console.warn(`[youtube-sync] ${kind} of ${channel.id}: ${message}`);
      } else {
        console.error(`[youtube-sync] ${kind} of ${channel.id} failed`, error);
      }
      try {
        // `getAccessToken` marks the channel itself when Google refuses to renew the token.
        if (error instanceof YouTubeApiError && error.isAuthError) {
          await integrationRepository.markRefreshNeeded(channel.id);
        }
        await saveState(channel, STATE_KIND[kind], { error: message });
      } catch (saveError) {
        console.error(`[youtube-sync] could not save the state of ${channel.id}`, saveError);
      }
      if (error instanceof YouTubeApiError && error.isQuotaError) break;
    }
  }
  return { supported: true, channels: done };
};
