import 'server-only';
import { toLocal } from '@/shared/lib/zoned-time';
import { prisma } from '@/shared/lib/prisma';
import { COMPARE_DAYS } from '../../config/research';
import type { ReelBreakdown } from '../../types/research';
import { reelSubject, type TeamTenant } from '../ai-team/team-jobs';
import { rankByChannel, shorten, type RankedResult } from '../ai/weekly-plan.learning';
import { competitorHandle } from '../analytics/competitor.service';
import { hostLabel } from './report.checks';
import type { OwnPost, ReelNote } from './report.material';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A post of yesterday is still collecting likes and would look like one that did badly. */
const MIN_AGE_DAYS = 2;
const MAX_ROWS = 400;
/** Shown without a ranking, when too few posts have numbers. */
const RECENT_POSTS = 8;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Said before the press, with how many there are. */
export const OWN_POSTS_LABEL = 'Our own posts with numbers. The best and weakest are read.';
const REELS_LOOKED_AT = 30;
const REELS = 6;

export function loadChannels({ organizationId, customerId }: TeamTenant) {
  return prisma.socialIntegration.findMany({
    where: { organizationId, customerId, deletedAt: null },
    select: { id: true, name: true },
  });
}
type Channels = Awaited<ReturnType<typeof loadChannels>>;

/** Synced posts know only their channel, so `channels` must be those of the client. */
const ownPostsWhere = (channels: Channels, now = Date.now()) => ({
  integrationId: { in: channels.map((channel) => channel.id) },
  type: { not: 'story' },
  publishedAt: {
    gte: new Date(now - COMPARE_DAYS * DAY_MS),
    lte: new Date(now - MIN_AGE_DAYS * DAY_MS),
  },
});

export async function countOwnPosts(tenant: TeamTenant): Promise<number> {
  const channels = await loadChannels(tenant);
  return prisma.socialExternalPost.count({ where: ownPostsWhere(channels) });
}

/** The posts of the last 90 days that did best and worst, per channel. */
export async function loadOwnPosts(tenant: TeamTenant, timeZone: string): Promise<OwnPost[]> {
  const channels = await loadChannels(tenant);
  const names = new Map(channels.map((channel) => [channel.id, channel.name]));
  const rows = await prisma.socialExternalPost.findMany({
    where: ownPostsWhere(channels),
    orderBy: { publishedAt: 'desc' },
    take: MAX_ROWS,
    select: {
      integrationId: true,
      type: true,
      caption: true,
      permalink: true,
      likes: true,
      comments: true,
      shares: true,
      saves: true,
      reach: true,
      publishedAt: true,
    },
  });
  const posts = rows.map((row) => ({
    ...row,
    channelName: names.get(row.integrationId) ?? 'channel',
  }));
  type Row = (typeof posts)[number];
  const toPost = (row: Row & { rate?: number }, rank: OwnPost['rank']): OwnPost => {
    const { weekday, hour } = toLocal(row.publishedAt, timeZone);
    return {
      rank,
      kind: row.type === 'carousel_album' ? 'carousel' : row.type,
      channel: row.channelName,
      when: `${WEEKDAYS[weekday]} ${String(hour).padStart(2, '0')}:00`,
      numbers: [
        ...(row.rate === undefined ? [] : [`engagement ${(row.rate * 100).toFixed(1)}%`]),
        ...(['likes', 'comments', 'shares', 'saves', 'reach'] as const).flatMap((key) =>
          row[key] === null ? [] : [`${key} ${row[key]}`]
        ),
      ].join(', '),
      caption: shorten(row.caption ?? '', 300),
      url: row.permalink,
    };
  };
  // The ranking hands back the rows it was given, link included.
  const ranked = (list: RankedResult[]) => list as (RankedResult & Row)[];
  const rankings = rankByChannel(posts);
  if (rankings.length === 0) {
    return posts.slice(0, RECENT_POSTS).map((row) => toPost(row, 'recent'));
  }
  return rankings.flatMap(({ best, least }) => [
    ...ranked(best).map((row) => toPost(row, 'best')),
    ...ranked(least).map((row) => toPost(row, 'least')),
  ]);
}

/** Also of a reel that is being taken apart again: until that is done, the last one counts. */
function doneReelJobs({ organizationId, customerId }: TeamTenant, studyIds: readonly string[]) {
  return {
    organizationId,
    customerId,
    kind: 'REEL' as const,
    status: { in: ['READY' as const, 'ACCEPTED' as const] },
    subject: { in: studyIds.map(reelSubject) },
  };
}

function loadStudies({ organizationId, customerId }: TeamTenant) {
  return prisma.socialReelStudy.findMany({
    where: { organizationId, customerId },
    orderBy: { createdAt: 'desc' },
    take: REELS_LOOKED_AT,
    select: { id: true, origin: true, title: true, handle: true, link: true },
  });
}

/** Reels that were taken apart, as far as the report reads them. */
export async function countReels(tenant: TeamTenant): Promise<number> {
  const studies = await loadStudies(tenant);
  if (studies.length === 0) return 0;
  const done = await prisma.socialAiTeamJob.groupBy({
    by: ['subject'],
    where: doneReelJobs(
      tenant,
      studies.map((study) => study.id)
    ),
  });
  return Math.min(done.length, REELS);
}

/** The newest finished breakdowns. */
export async function loadReelNotes(tenant: TeamTenant): Promise<ReelNote[]> {
  const studies = await loadStudies(tenant);
  if (studies.length === 0) return [];
  const jobs = await prisma.socialAiTeamJob.findMany({
    where: doneReelJobs(
      tenant,
      studies.map((study) => study.id)
    ),
    orderBy: { createdAt: 'asc' },
    select: { subject: true, output: true },
  });
  // The newest comes last and stays.
  const bySubject = new Map(jobs.map((job) => [job.subject, job.output]));
  return studies
    .flatMap((study): ReelNote[] => {
      const breakdown = bySubject.get(reelSubject(study.id)) as unknown as ReelBreakdown | null;
      if (!breakdown) return [];
      const { title, handle, link, origin } = study;
      return [{ title, handle, link, isOurs: origin === 'OWN', breakdown }];
    })
    .slice(0, REELS);
}

/** The client's own website, as given to the researcher, else that of its shop. */
export async function loadOwnWebsite({
  organizationId,
  customerId,
}: TeamTenant): Promise<string | null> {
  const [jobs, store] = await Promise.all([
    prisma.socialAiTeamJob.findMany({
      where: { organizationId, customerId, kind: 'RESEARCH' },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { request: true },
    }),
    prisma.socialShopifyStore.findFirst({
      where: { organizationId, customerId },
      select: { primaryUrl: true },
    }),
  ]);
  const given = jobs.map((job) => (job.request as { website?: string | null } | null)?.website);
  return given.find(Boolean) ?? store?.primaryUrl ?? null;
}

/** Names that must not be in our own posts. */
export async function loadOtherNames({
  organizationId,
  customerId,
}: TeamTenant): Promise<string[]> {
  const own = { organizationId, customerId };
  const [accounts, sites] = await Promise.all([
    prisma.socialCompetitor.findMany({ where: own, select: { name: true, externalId: true } }),
    prisma.socialCompetitorSite.findMany({ where: own, select: { name: true, url: true } }),
  ]);
  return [
    ...accounts.flatMap(({ name, externalId }) => [name ?? '', competitorHandle(externalId)]),
    ...sites.flatMap(({ name, url }) => [name, hostLabel(url) ?? '']),
  ].filter(Boolean);
}
