import 'server-only';
import type { SocialTrendSource } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import {
  GOOGLE_SOURCE_NAME,
  TREND_HIDDEN_DAYS,
  type TrendOrigin,
  type TrendRegion,
} from '../../config/trends';
import { parseCompetitorMedia } from '../analytics/competitor-media';
import { competitorHandle } from '../analytics/competitor.service';
import { shorten } from '../ai/weekly-plan.learning';
import { fetchFeed } from '../autoposts/rss-feed';
import { fetchGoogleTrends, type GoogleSearch } from './google-trends';
import {
  findOutliers,
  OUTLIER_MIN_SAMPLE,
  outlierDetail,
  toPostFormat,
  type OutlierResult,
  type ScoredPost,
} from './outliers';
import { youtubeTrendsService } from './youtube-trends.service';
import {
  competitorSourceKey,
  googleSourceKey,
  ownPostsSourceKey,
  readFailure,
  readState,
  saveSourceState,
  saveTrends,
  type NewTrend,
  type ReadResult,
  type TrendOwner,
} from './trend.store';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A second try of the job, or a restart, does not read again what went well. */
const FRESH_MS = 6 * HOUR_MS;
/** Competitor numbers are synced every night; after this the sync has a problem. */
const SNAPSHOT_STALE_MS = 3 * DAY_MS;
const FEED_ITEMS = 20;
const OWN_POST_DAYS = 90;
const OWN_POSTS_READ = 300;
const CAPTION_TITLE_LENGTH = 120;

function isFresh(source: Pick<SocialTrendSource, 'lastReadAt' | 'status'> | undefined, now: Date) {
  return (
    source?.status === 'OK' &&
    source.lastReadAt !== null &&
    now.getTime() - source.lastReadAt.getTime() < FRESH_MS
  );
}

// ------------------------------------------------------------------------- Google and the feeds

function toTrend(search: GoogleSearch): NewTrend {
  return {
    title: search.title,
    link: search.link,
    sourceName: GOOGLE_SOURCE_NAME,
    region: 'INDIA',
    date: search.date,
    excerpt: search.headline ? `In the news: ${search.headline}` : null,
    detail: search.traffic ? `Google counts ${search.traffic} searches` : null,
  };
}

/** One request for all workspaces. Returns the error of the read, if any. */
async function readGoogle(organizationIds: readonly string[], now: Date): Promise<string | null> {
  const known = await prisma.socialTrendSource.findMany({
    where: { sourceKey: { in: organizationIds.map(googleSourceKey) } },
  });
  const due = organizationIds.filter(
    (id) =>
      !isFresh(
        known.find((row) => row.sourceKey === googleSourceKey(id)),
        now
      )
  );
  if (due.length === 0) return null;

  let searches: GoogleSearch[] = [];
  let failure: string | null = null;
  try {
    searches = await fetchGoogleTrends();
  } catch (error) {
    console.error('[trends] Google searches could not be read', error);
    failure = readFailure(error);
  }
  for (const organizationId of due) {
    const owner: TrendOwner = { organizationId, customerId: null };
    const source = {
      owner,
      origin: 'GOOGLE' as const,
      sourceKey: googleSourceKey(organizationId),
      name: GOOGLE_SOURCE_NAME,
      region: 'INDIA' as const,
    };
    try {
      if (!failure) await saveTrends(owner, 'GOOGLE', null, searches.map(toTrend), now);
      await saveSourceState(source, failure ? { ok: false, note: failure } : { ok: true }, now);
    } catch (error) {
      console.error(`[trends] Google searches could not be saved for ${organizationId}`, error);
      failure ??= 'Google searches could not be saved';
    }
  }
  return failure;
}

export interface FeedSource {
  id: string;
  organizationId: string;
  name: string;
  url: string | null;
  region: TrendRegion;
}

/** Reads one feed and keeps title, link, date and a short part of its newest items. */
export async function readFeed(source: FeedSource, now: Date): Promise<void> {
  const feed = await fetchFeed(source.url ?? '');
  const oldest = now.getTime() - TREND_HIDDEN_DAYS * DAY_MS;
  const trends = feed.items
    .filter((item) => !item.date || item.date.getTime() >= oldest)
    .slice(0, FEED_ITEMS)
    .map((item): NewTrend => ({
      title: item.title,
      link: item.url,
      sourceName: source.name,
      region: source.region,
      date: item.date ?? null,
      excerpt: item.description,
    }));
  const owner: TrendOwner = { organizationId: source.organizationId, customerId: null };
  await saveTrends(owner, 'FEED', source.id, trends, now);
  await saveFeedState(
    source.id,
    { ok: true, note: trends.length === 0 ? 'Nothing new in the last 30 days' : null },
    now
  );
}

/** No upsert: that would bring back a feed that was removed during the read. */
async function saveFeedState(id: string, result: ReadResult, now: Date): Promise<void> {
  await prisma.socialTrendSource.updateMany({ where: { id }, data: readState(result, now) });
}

async function readFeeds(now: Date): Promise<string[]> {
  const feeds = await prisma.socialTrendSource.findMany({ where: { origin: 'FEED' } });
  const failures: string[] = [];
  for (const feed of feeds) {
    if (isFresh(feed, now)) continue;
    try {
      await readFeed(feed, now);
    } catch (error) {
      console.error(`[trends] feed ${feed.id} could not be read`, error);
      failures.push(feed.id);
      await saveFeedState(feed.id, { ok: false, note: readFailure(error) }, now).catch(
        (saveError) => console.error('[trends] could not note a failed feed', saveError)
      );
    }
  }
  return failures;
}

// -------------------------------------------------------------- posts that did better than usual

interface ReadPost extends ScoredPost {
  caption: string | null;
  permalink: string | null;
}

function sampleNote({ hasEnough, sample }: OutlierResult): string | null {
  return hasEnough
    ? null
    : `Too few posts with visible likes to say what is usual (${sample} of ${OUTLIER_MIN_SAMPLE + 1})`;
}

async function saveOutliers(
  owner: TrendOwner & { customerId: string },
  origin: Extract<TrendOrigin, 'COMPETITOR' | 'OWN_POST'>,
  account: { id: string; name: string },
  posts: readonly ReadPost[],
  now: Date
): Promise<OutlierResult> {
  const result = findOutliers(posts, now, TREND_HIDDEN_DAYS);
  const byId = new Map(posts.map((post) => [post.id, post]));
  const trends = result.outliers.flatMap((outlier): NewTrend[] => {
    const post = byId.get(outlier.id);
    if (!post?.permalink) return [];
    const caption = post.caption?.replace(/\s+/g, ' ').trim() ?? '';
    return [
      {
        title: shorten(caption, CAPTION_TITLE_LENGTH) || `Post of ${account.name} without a text`,
        link: post.permalink,
        sourceName: account.name,
        region: 'UNKNOWN',
        date: post.at,
        excerpt: caption.length > CAPTION_TITLE_LENGTH ? caption : null,
        multiple: outlier.multiple,
        detail: outlierDetail(post.format, outlier),
      },
    ];
  });
  const kept = await saveTrends(owner, origin, account.id, trends, now);
  // What was above the line before and is not any more goes off the page.
  await prisma.socialTrendItem.updateMany({
    where: {
      organizationId: owner.organizationId,
      customerId: owner.customerId,
      origin,
      refId: account.id,
      multiple: { not: null },
      dedupeKey: { notIn: kept },
    },
    data: { multiple: null },
  });
  return result;
}

async function readCompetitors(owner: TrendOwner & { customerId: string }, now: Date) {
  const competitors = await prisma.socialCompetitor.findMany({
    where: owner,
    include: { snapshots: { orderBy: { date: 'desc' }, take: 1 } },
  });
  for (const competitor of competitors) {
    const name = `@${competitorHandle(competitor.externalId)}`;
    const source = {
      owner,
      origin: 'COMPETITOR' as const,
      sourceKey: competitorSourceKey(competitor.id),
      name,
    };
    try {
      const snapshot = competitor.snapshots.at(0);
      if (!snapshot) {
        const note =
          competitor.lastReadError ?? 'No posts read yet. A new account is read within a day.';
        await saveSourceState(source, { ok: false, note }, now);
        continue;
      }
      const posts = parseCompetitorMedia(snapshot.recentMedia).map((item) => ({
        id: item.id,
        at: new Date(item.timestamp),
        format: toPostFormat(item.mediaType),
        likes: item.likeCount,
        comments: item.commentsCount,
        caption: item.caption,
        permalink: item.permalink,
      }));
      const result = await saveOutliers(
        owner,
        'COMPETITOR',
        { id: competitor.id, name },
        posts,
        now
      );
      const isStale = now.getTime() - snapshot.date.getTime() > SNAPSHOT_STALE_MS;
      const note = isStale
        ? 'Instagram gave no new numbers for this account lately'
        : sampleNote(result);
      await saveSourceState(source, { ok: !isStale, asOf: snapshot.date, note }, now);
    } catch (error) {
      console.error(`[trends] competitor ${competitor.id} could not be read`, error);
      await saveSourceState(source, { ok: false, note: readFailure(error) }, now);
    }
  }
}

async function readOwnPosts(owner: TrendOwner & { customerId: string }, now: Date) {
  const channels = await prisma.socialIntegration.findMany({
    where: { ...owner, deletedAt: null, providerIdentifier: { in: ['instagram', 'facebook'] } },
    select: { id: true, name: true },
  });
  if (channels.length === 0) return;
  const source = {
    owner,
    origin: 'OWN_POST' as const,
    sourceKey: ownPostsSourceKey(owner.customerId),
    name: "This client's own posts",
  };
  try {
    const notes: string[] = [];
    for (const channel of channels) {
      const rows = await prisma.socialExternalPost.findMany({
        where: {
          integrationId: channel.id,
          type: { not: 'story' },
          publishedAt: { gte: new Date(now.getTime() - OWN_POST_DAYS * DAY_MS) },
        },
        orderBy: { publishedAt: 'desc' },
        take: OWN_POSTS_READ,
      });
      const posts = rows.map((row) => ({
        id: row.id,
        at: row.publishedAt,
        format: toPostFormat(row.type),
        likes: row.likes ?? 0,
        comments: row.comments ?? 0,
        caption: row.caption,
        permalink: row.permalink,
      }));
      const result = await saveOutliers(owner, 'OWN_POST', channel, posts, now);
      const note = sampleNote(result);
      if (note) notes.push(`${channel.name}: ${note.charAt(0).toLowerCase()}${note.slice(1)}`);
    }
    await saveSourceState(source, { ok: true, note: notes.join('. ') || null }, now);
  } catch (error) {
    console.error(`[trends] own posts of client ${owner.customerId} could not be read`, error);
    await saveSourceState(source, { ok: false, note: readFailure(error) }, now);
  }
}

// ------------------------------------------------------------------------------------- the job

export const trendReadService = {
  /**
   * The daily read of every source. Each source stands on its own: one that fails is noted and the
   * others go on. Fails at the end when something outside could not be reached, so that the queue
   * tries that again later.
   */
  async run(now = new Date()): Promise<{ clients: number }> {
    const clients = await prisma.socialCustomer.findMany({
      where: { deletedAt: null },
      select: { id: true, organizationId: true },
    });
    const organizationIds = [...new Set(clients.map((client) => client.organizationId))];
    const googleFailure = await readGoogle(organizationIds, now);
    const feedFailures = await readFeeds(now);
    for (const { id, organizationId } of clients) {
      const owner = { organizationId, customerId: id };
      try {
        await readCompetitors(owner, now);
        await readOwnPosts(owner, now);
      } catch (error) {
        console.error(`[trends] posts of client ${id} could not be read`, error);
      }
    }
    const youtubeFailure = await youtubeTrendsService.refresh(now);
    const failed = [
      ...(googleFailure ? [`Google (${googleFailure})`] : []),
      ...(feedFailures.length > 0 ? [`${feedFailures.length} feed(s)`] : []),
      ...(youtubeFailure ? [`YouTube (${youtubeFailure})`] : []),
    ];
    if (failed.length > 0) throw new Error(`Could not read ${failed.join(' and ')}`);
    return { clients: clients.length };
  },
};
