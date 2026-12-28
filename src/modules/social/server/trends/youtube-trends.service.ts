import 'server-only';
import { z } from 'zod';
import type { Prisma, SocialYouTubeList } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import {
  YOUTUBE_TOPIC_DAYS,
  YOUTUBE_TOPIC_MAX_LENGTH,
  YOUTUBE_TOPIC_MIN_LENGTH,
} from '../../config/trends';
import type {
  YouTubeTrendsResponse,
  YouTubeVideoItem,
  YouTubeVideoList,
} from '../../types/youtube-trend';
import { shorten } from '../ai/weekly-plan.learning';
import { integrationService } from '../integrations/integration.service';
import {
  fetchPopularVideos,
  searchShortVideos,
  YouTubeApiError,
  youtubeCount,
  type YouTubeLogin,
  type YouTubePublicVideo,
} from '../integrations/providers/google/youtube-api';
import { loadClient } from './trend-client';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const REGION = 'IN';
const CHART_KEY = `chart:${REGION}`;
const VIDEOS = 24;
/** A second try of the job, or a topic typed twice, does not read again what is new. */
const FRESH_MS = 12 * HOUR_MS;
/** YouTube allows 30 days. A week is enough for a page about now. */
const KEEP_MS = 7 * DAY_MS;
/**
 * Google allows 100 searches a day for the whole app. The daily job may use this many, and people
 * who type a topic the rest up to the second number, so that something is always left.
 */
const JOB_SEARCHES_PER_DAY = 50;
export const SEARCHES_PER_DAY = 80;

const DAY_LIMIT_NOTE =
  'No YouTube searches are left for today. This topic is read tomorrow morning.';

export const youtubeTopicSchema = z.object({
  /** Empty = stop following a topic. */
  topic: z
    .string()
    .transform((text) => text.replace(/\s+/g, ' ').trim())
    .pipe(
      z
        .string()
        .max(YOUTUBE_TOPIC_MAX_LENGTH, 'Use a shorter topic')
        .refine(
          (text) => text === '' || (text.length >= YOUTUBE_TOPIC_MIN_LENGTH && /\p{L}/u.test(text)),
          'Type a topic, for example silk sarees'
        )
    ),
});

const topicKey = (topic: string) => `topic:${topic.toLowerCase()}`;

/** Google's day starts at midnight US Pacific time. */
export function quotaDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

// ------------------------------------------------------------------------------------- login

/** Any working YouTube channel of the workspace; only public lists are read with it. */
function findChannel(organizationId: string) {
  return prisma.socialIntegration.findFirst({
    where: {
      organizationId,
      providerIdentifier: 'youtube',
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
    },
    orderBy: { createdAt: 'asc' },
  });
}

async function isReady(organizationId: string): Promise<boolean> {
  return Boolean(getServerEnv().YOUTUBE_API_KEY) || (await findChannel(organizationId)) !== null;
}

/** The app's own key when there is one, else a connected channel. Null = nothing is set up. */
async function findLogin(organizationId: string): Promise<YouTubeLogin | null> {
  const apiKey = getServerEnv().YOUTUBE_API_KEY;
  if (apiKey) return { apiKey };
  const channel = await findChannel(organizationId);
  return channel ? integrationService.getAccessToken(channel) : null;
}

// -------------------------------------------------------------------------------- the lists

/** "PT1M5S" -> 65 */
export function durationSeconds(text: string | undefined): number | null {
  const match = text?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return null;
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return ((days * 24 + hours) * 60 + minutes) * 60 + seconds;
}

function toVideo({ id, snippet, contentDetails, statistics }: YouTubePublicVideo) {
  if (!snippet?.title || !snippet.publishedAt) return [];
  const video: YouTubeVideoItem = {
    id,
    title: snippet.title,
    channel: snippet.channelTitle ?? '',
    link: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`,
    thumbnailUrl: snippet.thumbnails?.medium?.url ?? snippet.thumbnails?.default?.url ?? null,
    publishedAt: snippet.publishedAt,
    views: youtubeCount(statistics?.viewCount),
    seconds: durationSeconds(contentDetails?.duration),
  };
  return [video];
}

function isWithin(date: Date | null, ms: number, now: Date): boolean {
  return date !== null && now.getTime() - date.getTime() < ms;
}

function toList(row: SocialYouTubeList | undefined, now: Date): YouTubeVideoList | null {
  if (!row) return null;
  // The job deletes old rows; this holds also while it does not run.
  const isUsable = isWithin(row.readAt, KEEP_MS, now);
  return {
    // Written only here, from `toVideo`.
    videos: isUsable ? (row.videos as unknown as YouTubeVideoItem[]) : [],
    readAt: isUsable ? (row.readAt?.toISOString() ?? null) : null,
    note: row.note,
  };
}

/** Our own words for what YouTube refuses; anything else without its details. */
function failureNote(error: unknown): string {
  return error instanceof YouTubeApiError ? error.message : 'YouTube could not be reached';
}

/** Reads one list and stores it. A failed read is noted and leaves the videos that are there. */
async function readList(
  listKey: string,
  fetchVideos: () => Promise<YouTubePublicVideo[]>,
  now: Date
): Promise<unknown> {
  try {
    const videos = (await fetchVideos()).flatMap(toVideo) as unknown as Prisma.InputJsonValue;
    const data = { videos, readAt: now, triedAt: now, note: null };
    await prisma.socialYouTubeList.upsert({
      where: { listKey },
      update: data,
      create: { listKey, ...data },
    });
    return null;
  } catch (error) {
    console.error(`[trends] YouTube list ${listKey} could not be read`, error);
    const data = { triedAt: now, note: shorten(failureNote(error), 300) };
    await prisma.socialYouTubeList.upsert({
      where: { listKey },
      update: data,
      create: { listKey, videos: [], ...data },
    });
    return error;
  }
}

const readChart = (login: YouTubeLogin, now: Date) =>
  readList(CHART_KEY, () => fetchPopularVideos(REGION, VIDEOS, login), now);

const readTopic = (topic: string, login: YouTubeLogin, now: Date) =>
  readList(
    topicKey(topic),
    () =>
      searchShortVideos(
        {
          query: topic,
          regionCode: REGION,
          publishedAfter: new Date(now.getTime() - YOUTUBE_TOPIC_DAYS * DAY_MS),
          maxResults: VIDEOS,
        },
        login
      ),
    now
  );

/** Takes one search off today's limit before it is done. False = none left. */
async function takeSearch(limit: number, now: Date): Promise<boolean> {
  const day = quotaDay(now);
  await prisma.socialYouTubeUsage.createMany({ data: [{ day }], skipDuplicates: true });
  const { count } = await prisma.socialYouTubeUsage.updateMany({
    where: { day, searches: { lt: limit } },
    data: { searches: { increment: 1 } },
  });
  return count > 0;
}

function isDue(row: SocialYouTubeList | undefined, now: Date): boolean {
  return !isWithin(row?.readAt ?? null, FRESH_MS, now);
}

/** Another list would get the same answer. */
function stopsAll(error: unknown): boolean {
  return error instanceof YouTubeApiError && (error.isQuotaError || error.status === 403);
}

// ----------------------------------------------------------------------------------- service

/** For the agency only: nothing of this may be shown in the client portal. */
export const youtubeTrendsService = {
  /** Shows what was read before; opening the page never asks YouTube. */
  async list(scope: ClientScope): Promise<YouTubeTrendsResponse> {
    const { organizationId, customerId } = await loadClient(scope);
    const [ready, followed] = await Promise.all([
      isReady(organizationId),
      prisma.socialYouTubeTopic.findFirst({ where: { organizationId, customerId } }),
    ]);
    const topic = followed?.topic ?? null;
    if (!ready) return { isReady: false, popular: null, topic, shortVideos: null };
    const now = new Date();
    const rows = await prisma.socialYouTubeList.findMany({
      where: { listKey: { in: [CHART_KEY, ...(topic ? [topicKey(topic)] : [])] } },
    });
    const listOf = (key: string) =>
      toList(
        rows.find((row) => row.listKey === key),
        now
      );
    return {
      isReady: true,
      popular: listOf(CHART_KEY),
      topic,
      shortVideos: topic ? listOf(topicKey(topic)) : null,
    };
  },

  /**
   * The topic of this client. A topic nobody read lately is read right away, and so is the chart
   * when it is missing, because setting a topic is the first thing people do here.
   */
  async setTopic(scope: ClientScope, topic: string): Promise<{ note: string | null }> {
    const { organizationId, customerId } = await loadClient(scope);
    if (!topic) {
      await prisma.socialYouTubeTopic.deleteMany({ where: { organizationId, customerId } });
      return { note: null };
    }
    await prisma.socialYouTubeTopic.upsert({
      where: { customerId },
      update: { topic },
      create: { organizationId, customerId, topic },
    });
    const now = new Date();
    const rows = await prisma.socialYouTubeList.findMany({
      where: { listKey: { in: [CHART_KEY, topicKey(topic)] } },
    });
    const chart = rows.find((row) => row.listKey === CHART_KEY);
    const known = rows.find((row) => row.listKey === topicKey(topic));
    if (chart && !isDue(known, now)) return { note: null };

    let login: YouTubeLogin | null;
    try {
      login = await findLogin(organizationId);
    } catch (error) {
      console.error('[trends] YouTube login could not be used', error);
      return { note: 'The YouTube channel of this workspace needs a new login.' };
    }
    if (!login) return { note: null };
    if (!chart) await readChart(login, now);
    if (!isDue(known, now)) return { note: null };
    if (!(await takeSearch(SEARCHES_PER_DAY, now))) return { note: DAY_LIMIT_NOTE };
    const error = await readTopic(topic, login, now);
    return { note: error ? failureNote(error) : null };
  },

  /**
   * The daily read: the chart once for everybody, then each topic once however many clients follow
   * it, the one that waited longest first. Returns what went wrong when trying again may help.
   */
  async refresh(now = new Date()): Promise<string | null> {
    try {
      const old = new Date(now.getTime() - KEEP_MS);
      await prisma.socialYouTubeList.deleteMany({
        where: { OR: [{ readAt: { lt: old } }, { readAt: null, triedAt: { lt: old } }] },
      });
      const followed = await prisma.socialYouTubeTopic.findMany({
        where: { customer: { deletedAt: null } },
        select: { organizationId: true, topic: true },
      });
      const rows = new Map(
        (await prisma.socialYouTubeList.findMany()).map((row) => [row.listKey, row])
      );

      const logins = new Map<string, YouTubeLogin | null>();
      const loginOf = async (organizationId: string) => {
        const known = logins.get(organizationId);
        if (known !== undefined) return known;
        const login = await findLogin(organizationId).catch((error) => {
          console.error(`[trends] YouTube login of ${organizationId} could not be used`, error);
          return null;
        });
        logins.set(organizationId, login);
        return login;
      };

      let failure: string | null = null;
      if (isDue(rows.get(CHART_KEY), now)) {
        const workspaces = await prisma.organization.findMany({ select: { id: true } });
        for (const { id } of workspaces) {
          const login = await loginOf(id);
          if (!login) continue;
          const error = await readChart(login, now);
          if (stopsAll(error)) return null;
          if (error) failure = failureNote(error);
          break;
        }
      }

      const topics = new Map<string, { topic: string; organizationIds: string[] }>();
      for (const { topic, organizationId } of followed) {
        const entry = topics.get(topicKey(topic)) ?? { topic, organizationIds: [] };
        entry.organizationIds.push(organizationId);
        topics.set(topicKey(topic), entry);
      }
      const waiting = [...topics]
        .filter(([key]) => isDue(rows.get(key), now))
        .sort(
          ([a], [b]) =>
            (rows.get(a)?.readAt?.getTime() ?? 0) - (rows.get(b)?.readAt?.getTime() ?? 0)
        );
      for (const [, { topic, organizationIds }] of waiting) {
        let login: YouTubeLogin | null = null;
        for (const id of organizationIds) login ??= await loginOf(id);
        if (!login) continue;
        if (!(await takeSearch(JOB_SEARCHES_PER_DAY, now))) break;
        const error = await readTopic(topic, login, now);
        // Tomorrow is a new day; trying again today would fail the same way.
        if (stopsAll(error)) return null;
        if (error) failure = failureNote(error);
      }
      return failure;
    } catch (error) {
      console.error('[trends] YouTube lists could not be saved', error);
      return 'the lists could not be saved';
    }
  },
};
