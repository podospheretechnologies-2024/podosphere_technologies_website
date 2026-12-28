import 'server-only';
import type { SocialIntegration } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { ProviderError, RefreshTokenError } from '../integrations/core/provider.errors';
import { integrationRepository } from '../integrations/integration.repository';
import { integrationService } from '../integrations/integration.service';
import { warnAboutEndingLogins } from '../integrations/providers/linkedin/expiry-warning';
import { LinkedInPageProvider } from '../integrations/providers/linkedin/linkedin-page.provider';
import { findSyncableChannels, type ProviderSync, type ProviderSyncKind } from './provider-sync';

/** Company pages only: LinkedIn gives an app like this one no numbers of a personal profile. */
const PAGE = 'linkedin-page';

const DAY_MS = 24 * 60 * 60 * 1000;
/** LinkedIn lets apps keep the numbers of a page for one year. */
const KEEP_DAYS = 365;
const FIRST_SYNC_DAYS = 90;
/** Later runs read some days again, because LinkedIn still corrects the last few. */
const RESYNC_DAYS = 7;
const RECENT_POST_DAYS = 30;
const POSTS_PER_REQUEST = 50;

/** Kinds of post ids that have numbers, with the name of the parameter that asks for them. */
const POST_KINDS = [
  { prefix: 'urn:li:share:', parameter: 'shares', field: 'share' },
  { prefix: 'urn:li:ugcPost:', parameter: 'ugcPosts', field: 'ugcPost' },
] as const;

interface ShareNumbers {
  impressionCount?: number;
  uniqueImpressionsCount?: number;
  clickCount?: number;
  likeCount?: number;
  commentCount?: number;
  shareCount?: number;
}

interface ShareStatistics {
  elements?: {
    share?: string;
    ugcPost?: string;
    timeRange?: { start?: number };
    totalShareStatistics?: ShareNumbers;
  }[];
}

const linkedin = new LinkedInPageProvider();

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
/** Midnight UTC, the way days are stored. */
const dayOf = (time: number) => new Date(Math.floor(time / DAY_MS) * DAY_MS);
const known = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** What a page or a post got; null is a number that LinkedIn did not give. */
function numbersOf(stats: ShareNumbers = {}) {
  return {
    impressions: known(stats.impressionCount),
    reach: known(stats.uniqueImpressionsCount),
    clicks: known(stats.clickCount),
    likes: known(stats.likeCount),
    comments: known(stats.commentCount),
    shares: known(stats.shareCount),
  };
}

const pageUrn = (channel: SocialIntegration) =>
  encodeURIComponent(`urn:li:organization:${channel.internalId}`);

function readStatistics(channel: SocialIntegration, token: string, filter: string) {
  return linkedin.read<ShareStatistics>(
    token,
    `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${pageUrn(channel)}&${filter}`,
    'load page numbers'
  );
}

/** Our own published posts get a row that the numbers are saved in. Asks LinkedIn nothing. */
async function savePosts(channel: SocialIntegration): Promise<void> {
  const posts = await prisma.socialPost.findMany({
    where: {
      integrationId: channel.id,
      state: 'PUBLISHED',
      parentPostId: null,
      deletedAt: null,
      releaseId: { not: null },
      publishDate: { gte: daysAgo(KEEP_DAYS) },
    },
    select: { releaseId: true, releaseUrl: true, content: true, publishDate: true },
  });
  if (posts.length === 0) return;
  await prisma.socialExternalPost.createMany({
    data: posts.map((post) => ({
      integrationId: channel.id,
      externalId: post.releaseId!,
      type: 'post',
      caption: post.content || null,
      permalink: post.releaseUrl,
      publishedAt: post.publishDate,
    })),
    skipDuplicates: true,
  });
}

async function savePostNumbers(channel: SocialIntegration): Promise<void> {
  const posts = await prisma.socialExternalPost.findMany({
    where: {
      integrationId: channel.id,
      OR: [{ publishedAt: { gte: daysAgo(RECENT_POST_DAYS) } }, { metricsAt: null }],
    },
    select: { id: true, externalId: true, metricsAt: true },
  });
  if (posts.length === 0) return;
  const token = await integrationService.getAccessToken(channel);

  for (const { prefix, parameter, field } of POST_KINDS) {
    const ofKind = posts.filter((post) => post.externalId.startsWith(prefix));
    for (let start = 0; start < ofKind.length; start += POSTS_PER_REQUEST) {
      const batch = ofKind.slice(start, start + POSTS_PER_REQUEST);
      const urns = batch.map((post) => encodeURIComponent(post.externalId)).join(',');
      const { elements } = await readStatistics(channel, token, `${parameter}=List(${urns})`);
      if (!elements) continue;
      const byUrn = new Map(elements.map((row) => [row[field], row.totalShareStatistics]));
      for (const { id, externalId, metricsAt } of batch) {
        // What was saved before stays when LinkedIn has nothing about the post now.
        if (metricsAt && !byUrn.get(externalId)) continue;
        // LinkedIn leaves out posts that nobody saw or clicked, and says to read that as 0.
        const numbers = byUrn.has(externalId)
          ? numbersOf(byUrn.get(externalId))
          : { impressions: 0, reach: 0, clicks: 0, likes: 0, comments: 0, shares: 0 };
        const interactions = [numbers.likes, numbers.comments, numbers.shares].filter(
          (value) => value !== null
        );
        await prisma.socialExternalPost.update({
          where: { id },
          data: {
            ...numbers,
            engagement: interactions.length
              ? interactions.reduce((sum, value) => sum + value, 0)
              : null,
            metricsAt: new Date(),
          },
        });
      }
    }
  }
}

async function saveDaily(integrationId: string, date: Date, metric: string, value: number | null) {
  if (value === null) return;
  await prisma.socialInsightDaily.upsert({
    where: { integrationId_date_metric: { integrationId, date, metric } },
    update: { value },
    create: { integrationId, date, metric, value },
  });
}

async function saveFollowers(channel: SocialIntegration, token: string): Promise<void> {
  const { firstDegreeSize } = await linkedin.read<{ firstDegreeSize?: number }>(
    token,
    `networkSizes/${pageUrn(channel)}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`,
    'load followers'
  );
  await saveDaily(channel.id, dayOf(Date.now()), 'followers', known(firstDegreeSize));
}

async function saveDailyTotals(channel: SocialIntegration, token: string): Promise<void> {
  const newest = await prisma.socialInsightDaily.findFirst({
    where: { integrationId: channel.id, metric: 'impressions' },
    orderBy: { date: 'desc' },
    select: { date: true },
  });
  // From the last saved day and not from today, so a channel that was away leaves no hole.
  const start = newest
    ? newest.date.getTime() - RESYNC_DAYS * DAY_MS
    : dayOf(daysAgo(FIRST_SYNC_DAYS).getTime()).getTime();
  const { elements = [] } = await readStatistics(
    channel,
    token,
    `timeIntervals=(timeRange:(start:${start},end:${Date.now()}),timeGranularityType:DAY)`
  );
  for (const { timeRange, totalShareStatistics } of elements) {
    if (timeRange?.start === undefined) continue;
    const date = dayOf(timeRange.start);
    for (const [metric, value] of Object.entries(numbersOf(totalShareStatistics))) {
      await saveDaily(channel.id, date, metric, value);
    }
  }
}

async function saveDailyNumbers(channel: SocialIntegration): Promise<void> {
  const token = await integrationService.getAccessToken(channel);
  // Each is saved also when the other one fails.
  const results = await Promise.allSettled([
    saveFollowers(channel, token),
    saveDailyTotals(channel, token),
  ]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/** Also for channels that are paused or wait for a reconnect. Our own posts themselves stay. */
async function dropOldNumbers(organizationId: string | undefined): Promise<void> {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId, providerIdentifier: PAGE },
    select: { id: true },
  });
  if (channels.length === 0) return;
  const integrationId = { in: channels.map((channel) => channel.id) };
  const cutoff = daysAgo(KEEP_DAYS);
  await prisma.socialInsightDaily.deleteMany({ where: { integrationId, date: { lt: cutoff } } });
  await prisma.socialExternalPost.deleteMany({
    where: { integrationId, publishedAt: { lt: cutoff } },
  });
}

const SYNC: Record<ProviderSyncKind, (channel: SocialIntegration) => Promise<void>> = {
  posts: savePosts,
  'post-metrics': savePostNumbers,
  'daily-numbers': saveDailyNumbers,
};

async function reportFailure(channel: SocialIntegration, error: unknown): Promise<void> {
  if (error instanceof RefreshTokenError) {
    await integrationRepository.markRefreshNeeded(channel.id);
  }
  console.error(
    `[analytics-worker] LinkedIn page ${channel.id}:`,
    error instanceof ProviderError ? error.message : error
  );
}

/** The numbers of company pages. LinkedIn only gives them when an admin of the page connected it. */
export const syncLinkedIn: ProviderSync = async (kind, { organizationId }) => {
  if (kind === 'daily-numbers') {
    for (const chore of [warnAboutEndingLogins, dropOldNumbers]) {
      await chore(organizationId).catch((error) =>
        console.error(`[analytics-worker] LinkedIn ${chore.name} failed`, error)
      );
    }
  }

  const channels = await findSyncableChannels([PAGE], { organizationId });
  for (const channel of channels) {
    try {
      await SYNC[kind](channel);
    } catch (error) {
      await reportFailure(channel, error).catch((failure) =>
        console.error(`[analytics-worker] LinkedIn page ${channel.id}`, failure)
      );
    }
  }
  return { supported: true, channels: channels.length };
};
