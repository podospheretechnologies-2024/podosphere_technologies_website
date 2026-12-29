import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { COMPARE_DAYS } from '../../config/research';
import { PUBLISHED_POST_TYPE_VALUES } from '../../config/published-posts';
import type { CompareAccount, CompetitorCompare } from '../../types/research';
import type { TeamTenant } from '../ai-team/team-jobs';
import { shorten } from '../ai/weekly-plan.learning';
import { parseCompetitorMedia } from '../analytics/competitor-media';
import { competitorHandle, competitorService } from '../analytics/competitor.service';
import { cleanLink } from '../trends/trend.store';
import { countAccount, topPosts, toKind, type CountedPost } from './compare.numbers';

const DAY_MS = 24 * 60 * 60 * 1000;
const TEXT_LENGTH = 160;
/** Read once a day; after this many days without news something is wrong. */
const STALE_DAYS = 3;
/** Far more than anybody posts in the window. */
const OWN_POSTS_MAX = 1000;

const textOf = (caption: string | null) => shorten(caption ?? '', TEXT_LENGTH) || null;
const linkOf = (permalink: string | null) => (permalink ? cleanLink(permalink) : null);
const isStale = (readAt: Date, now: Date) => now.getTime() - readAt.getTime() > STALE_DAYS * DAY_MS;

function newest(dates: readonly (Date | null | undefined)[]): Date | null {
  const times = dates.flatMap((date) => date?.getTime() ?? []);
  return times.length ? new Date(Math.max(...times)) : null;
}

/** Our side: the client's own Instagram accounts, from what the nightly sync saved. */
async function loadOwn(
  { organizationId, customerId }: TeamTenant,
  timeZone: string,
  now: Date
): Promise<CompareAccount[]> {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId, customerId, providerIdentifier: 'instagram', deletedAt: null },
    select: { id: true, name: true, username: true, refreshNeeded: true },
    orderBy: { createdAt: 'asc' },
  });
  return Promise.all(
    channels.map(async (channel): Promise<CompareAccount> => {
      const posted = { integrationId: channel.id, type: { in: PUBLISHED_POST_TYPE_VALUES } };
      const [followers, lastRead] = await Promise.all([
        prisma.socialInsightDaily.findFirst({
          where: { integrationId: channel.id, metric: 'followers' },
          orderBy: { date: 'desc' },
          select: { value: true, fetchedAt: true },
        }),
        prisma.socialExternalPost.aggregate({ where: posted, _max: { metricsAt: true } }),
      ]);
      const readAt = newest([followers?.fetchedAt, lastRead._max.metricsAt]);
      const base = {
        id: channel.id,
        handle: `@${competitorHandle(channel.username || channel.name)}`,
        isOurs: true,
      };
      if (!readAt) {
        return {
          ...base,
          numbers: null,
          top: [],
          readAt: null,
          problem: channel.refreshNeeded
            ? 'This account has to be connected again before its numbers can be read.'
            : 'Not read yet. Our own numbers are read every night.',
        };
      }
      const from = new Date(readAt.getTime() - COMPARE_DAYS * DAY_MS);
      const columns = {
        type: true,
        caption: true,
        permalink: true,
        likes: true,
        comments: true,
        publishedAt: true,
      } as const;
      const newestFirst = { publishedAt: 'desc' } as const;
      const [recent, before] = await Promise.all([
        prisma.socialExternalPost.findMany({
          where: { ...posted, publishedAt: { gte: from } },
          orderBy: newestFirst,
          take: OWN_POSTS_MAX,
          select: columns,
        }),
        // Shows that the account posted before the window, so that all of it counts.
        prisma.socialExternalPost.findMany({
          where: { ...posted, publishedAt: { lt: from } },
          orderBy: newestFirst,
          take: 1,
          select: columns,
        }),
      ]);
      const posts = [...recent, ...before].map((row): CountedPost => ({
        text: textOf(row.caption),
        link: linkOf(row.permalink),
        kind: toKind(row.type),
        likes: row.likes,
        comments: row.comments ?? 0,
        at: row.publishedAt,
      }));
      return {
        ...base,
        numbers: countAccount({
          posts,
          followers: followers ? Number(followers.value) : null,
          readAt,
          timeZone,
        }),
        top: topPosts(posts, readAt),
        readAt: readAt.toISOString(),
        problem: channel.refreshNeeded
          ? 'These numbers no longer change. Connect the account again.'
          : isStale(readAt, now)
            ? 'Instagram gave no new numbers for this account lately.'
            : null,
      };
    })
  );
}

async function loadCompetitors(
  { organizationId, customerId }: TeamTenant,
  timeZone: string,
  canRead: boolean,
  now: Date
): Promise<CompareAccount[]> {
  const rows = await prisma.socialCompetitor.findMany({
    where: { organizationId, customerId, platform: 'instagram' },
    include: { snapshots: { orderBy: { date: 'desc' }, take: 1 } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((row): CompareAccount => {
    const base = { id: row.id, handle: `@${competitorHandle(row.externalId)}`, isOurs: false };
    const snapshot = row.snapshots.at(0);
    if (!snapshot) {
      return {
        ...base,
        numbers: null,
        top: [],
        readAt: null,
        problem:
          row.lastReadError ??
          (canRead
            ? 'Not read yet. Accounts are read once a day.'
            : 'Connect an Instagram business or creator account first. Others are read through it.'),
      };
    }
    const readAt = snapshot.date;
    const posts = parseCompetitorMedia(snapshot.recentMedia).flatMap((item): CountedPost[] => {
      const at = new Date(item.timestamp);
      if (Number.isNaN(at.getTime())) return [];
      return [
        {
          text: textOf(item.caption),
          link: linkOf(item.permalink),
          kind: toKind(item.productType === 'REELS' ? 'REELS' : item.mediaType),
          likes: item.likesHidden ? null : item.likeCount,
          comments: item.commentsCount,
          at,
        },
      ];
    });
    return {
      ...base,
      // Saved as 0 when Instagram leaves the number out.
      numbers: countAccount({ posts, followers: snapshot.followers || null, readAt, timeZone }),
      top: topPosts(posts, readAt),
      readAt: readAt.toISOString(),
      problem:
        row.lastReadError ??
        (isStale(readAt, now) ? 'Instagram gave no new numbers for this account lately.' : null),
    };
  });
}

function tenantOf(from: ClientScope | TeamTenant): TeamTenant {
  if ('customerId' in from) return from;
  const customerId = singleAssignedCustomerId(from);
  if (!customerId) throw new HttpError(400, 'Select one client first');
  return { organizationId: from.organizationId, customerId };
}

/**
 * Our Instagram accounts beside those of the competitors, ours first. Only what is saved: it never
 * asks Instagram and uses no AI. The caller checked the rights on this client.
 */
export async function loadCompare(
  from: ClientScope | TeamTenant,
  now = new Date()
): Promise<CompetitorCompare> {
  const tenant = tenantOf(from);
  const { organizationId, customerId } = tenant;
  const [organization, canRead, sites] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { timeZone: true } }),
    competitorService.canSync(organizationId),
    prisma.socialCompetitorSite.findMany({
      where: { organizationId, customerId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, url: true },
    }),
  ]);
  const timeZone = resolveTimeZone(organization?.timeZone);
  const [own, competitors] = await Promise.all([
    loadOwn(tenant, timeZone, now),
    loadCompetitors(tenant, timeZone, canRead, now),
  ]);
  return { canRead, days: COMPARE_DAYS, accounts: [...own, ...competitors], sites };
}
