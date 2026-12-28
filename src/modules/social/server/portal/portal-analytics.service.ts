import 'server-only';
import { lastDays } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { loadDemographics } from '../analytics/audience.service';
import { sumDailyNumbers } from '../analytics/daily-numbers';
import { isMetaChannel } from '../../config/channel-traits';
import type { PortalSession } from '../approvals/approval.service';

export type PortalAnalyticsChannel = {
  name: string;
  picture: string | null;
  provider: string;
  followers: number | null;
  /** null for a channel whose platform gives no such number. */
  reach30: number | null;
  impressions30: number | null;
  posts30: number;
  /** Percent of the reach that came from followers; null when Meta gave no split. */
  followerReachShare: number | null;
  topCities: string[];
};

export type PortalAnalyticsBestPost = {
  id: string;
  channelName: string;
  caption: string | null;
  permalink: string | null;
  thumbnailUrl: string | null;
  publishedAt: string;
  likes: number;
  comments: number;
  reach: number | null;
  engagementRate: number | null;
};

export type PortalAnalyticsDto = {
  since: string;
  until: string;
  channels: PortalAnalyticsChannel[];
  bestPosts: PortalAnalyticsBestPost[];
};

const TOP_CITIES = 3;

function percentOf(part: number | undefined, rest: number | undefined): number | null {
  const total = (part ?? 0) + (rest ?? 0);
  return total > 0 ? Math.round(((part ?? 0) / total) * 100) : null;
}

export const portalAnalyticsService = {
  async get(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>,
    days = 30
  ): Promise<PortalAnalyticsDto> {
    const window = lastDays(days, await orgTimeZone(session.organizationId));
    const publishedAt = { gte: window.fromAt, lt: window.until };

    const integrations = await prisma.socialIntegration.findMany({
      where: {
        organizationId: session.organizationId,
        customerId: session.customerId,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        picture: true,
        providerIdentifier: true,
      },
      orderBy: { name: 'asc' },
    });

    const integrationIds = integrations.map((row) => row.id);
    if (integrationIds.length === 0) {
      return {
        since: window.fromDay,
        until: window.toDay,
        channels: [],
        bestPosts: [],
      };
    }

    const [followers, insights, posts30, bestRaw, splits, people] = await Promise.all([
      prisma.socialInsightDaily.findMany({
        where: { integrationId: { in: integrationIds }, metric: 'followers' },
        orderBy: { date: 'desc' },
        distinct: ['integrationId'],
        select: { integrationId: true, value: true },
      }),
      prisma.socialInsightDaily.findMany({
        where: {
          integrationId: { in: integrationIds },
          date: { gte: window.from, lte: window.to },
          metric: { in: ['reach', 'impressions'] },
        },
        select: { integrationId: true, metric: true, value: true },
      }),
      prisma.socialExternalPost.groupBy({
        by: ['integrationId'],
        where: {
          integrationId: { in: integrationIds },
          publishedAt,
        },
        _count: { _all: true },
      }),
      prisma.socialExternalPost.findMany({
        where: {
          integrationId: { in: integrationIds },
          publishedAt,
        },
        orderBy: [{ likes: 'desc' }, { publishedAt: 'desc' }],
        take: 8,
        select: {
          id: true,
          integrationId: true,
          caption: true,
          permalink: true,
          thumbnailUrl: true,
          publishedAt: true,
          likes: true,
          comments: true,
          reach: true,
          engagementRate: true,
        },
      }),
      sumDailyNumbers(integrationIds, { gte: window.from, lte: window.to }, [
        'reach.followers',
        'reach.non_followers',
      ]),
      loadDemographics(integrationIds),
    ]);

    const followersById = new Map(followers.map((row) => [row.integrationId, Number(row.value)]));
    const postsById = new Map(posts30.map((row) => [row.integrationId, row._count._all]));
    const reachById = new Map<string, number>();
    const impressionsById = new Map<string, number>();
    for (const row of insights) {
      const map = row.metric === 'reach' ? reachById : impressionsById;
      map.set(row.integrationId, (map.get(row.integrationId) ?? 0) + Number(row.value));
    }

    const channelById = new Map(integrations.map((row) => [row.id, row]));
    // Meta gives both numbers, so there nothing saved is 0. Elsewhere it is not known.
    const withoutRows = (row: (typeof integrations)[number]) => (isMetaChannel(row) ? 0 : null);
    const channels: PortalAnalyticsChannel[] = integrations.map((row) => ({
      name: row.name,
      picture: row.picture,
      provider: row.providerIdentifier,
      followers: followersById.get(row.id) ?? null,
      reach30: reachById.get(row.id) ?? withoutRows(row),
      impressions30: impressionsById.get(row.id) ?? withoutRows(row),
      posts30: postsById.get(row.id) ?? 0,
      followerReachShare: percentOf(
        splits.get(row.id)?.['reach.followers'],
        splits.get(row.id)?.['reach.non_followers']
      ),
      topCities: (people.get(row.id)?.follower?.city ?? [])
        .slice(0, TOP_CITIES)
        .map((city) => city.key),
    }));

    const bestPosts: PortalAnalyticsBestPost[] = bestRaw.map((post) => ({
      id: post.id,
      channelName: channelById.get(post.integrationId)?.name ?? 'Channel',
      caption: post.caption,
      permalink: post.permalink,
      thumbnailUrl: post.thumbnailUrl,
      publishedAt: post.publishedAt.toISOString(),
      likes: post.likes ?? 0,
      comments: post.comments ?? 0,
      reach: post.reach,
      engagementRate: post.engagementRate != null ? Number(post.engagementRate) : null,
    }));

    return {
      since: window.fromDay,
      until: window.toDay,
      channels,
      bestPosts,
    };
  },
};
