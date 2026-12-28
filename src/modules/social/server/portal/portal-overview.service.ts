import 'server-only';
import { lastDays, monthToDate } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { PUBLISHED_POST_TYPE_VALUES } from '../../config/published-posts';
import {
  PORTAL_BASE_PATH,
  isPortalAdSpendVisible,
  parsePortalTabsConfig,
} from '../../config/portal-tabs';
import { formatMoneyParts, moneyParts } from '../../lib/money-parts';
import type { PortalSession } from '../approvals/approval.service';
import { countPublishedPosts } from './portal-published-posts';
import { parsePortalGoals, type PortalGoalsConfig } from './portal-goals.schema';

const DAY_MS = 24 * 60 * 60 * 1000;

export type PortalOverviewTileId =
  'postsDue' | 'waitingApproval' | 'leads' | 'inboxWaiting' | 'spend30d' | 'followers';

export type PortalOverviewStat = {
  id: PortalOverviewTileId;
  label: string;
  value: string;
  href: string;
};

export type PortalOverviewRecentPost = {
  id: string;
  caption: string | null;
  permalink: string | null;
  thumbnailUrl: string | null;
  publishedAt: string;
  likes: number;
  comments: number;
  reach: number | null;
  channelName: string;
  channelPicture: string | null;
};

export type PortalMonthHighlight = {
  id: string;
  label: string;
  value: string;
};

export type PortalGoalProgress = {
  id: 'leads' | 'posts' | 'budget';
  label: string;
  current: number;
  target: number;
  unit: 'count' | 'money';
  currency?: string;
};

export type PortalOverviewDto = {
  /** First and last day (YYYY-MM-DD) of the 30-day tiles, today included. */
  range: { from: string; to: string };
  hasChannels: boolean;
  /** False for a new client: no channel, ad account or store is connected yet. */
  hasAnything: boolean;
  stats: PortalOverviewStat[];
  recentPosts: PortalOverviewRecentPost[];
  /** "What we did this month" feed. */
  thisMonth: PortalMonthHighlight[];
  goals: PortalGoalProgress[];
  goalsConfig: PortalGoalsConfig;
};

function formatCount(value: number | null): string {
  if (value == null) return '—';
  return new Intl.NumberFormat('en-IN').format(value);
}

async function countInboxWaiting(
  session: Pick<PortalSession, 'organizationId' | 'customerId'>
): Promise<number> {
  // PS-14: a real count, same definition as the agency Overview.
  return prisma.socialInboxThread.count({
    where: {
      organizationId: session.organizationId,
      customerId: session.customerId,
      lastDirection: 'inbound',
      status: 'open',
      closedAt: null,
      hiddenAt: null,
    },
  });
}

/** Tiles that open a tab the agency has hidden are left out: the link would lead nowhere. */
export function tilesOfOpenTabs(
  stats: PortalOverviewStat[],
  nav: readonly { href: string }[]
): PortalOverviewStat[] {
  return stats.filter((stat) => nav.some((tab) => tab.href === stat.href));
}

export const portalOverviewService = {
  async get(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>
  ): Promise<PortalOverviewDto> {
    const { organizationId, customerId } = session;
    const now = new Date();
    const weekAhead = new Date(now.getTime() + 7 * DAY_MS);
    const timeZone = await orgTimeZone(organizationId);
    // PS-08/09: same 30 days (org timezone, today included) as the agency Overview.
    const window = lastDays(30, timeZone, now);
    const month = monthToDate(timeZone, now);

    const [integrations, customer, metaAccounts, googleCount, shopify] = await Promise.all([
      prisma.socialIntegration.findMany({
        where: { organizationId, customerId, deletedAt: null },
        select: { id: true, name: true, picture: true },
      }),
      prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId, deletedAt: null },
        select: { portalTabs: true, portalGoals: true },
      }),
      prisma.adAccount.findMany({
        where: { organizationId, customerId, isAgencyAccount: false },
        select: { id: true, currency: true },
      }),
      prisma.socialGoogleAdsAccount.count({
        where: { organizationId, customerId },
      }),
      prisma.socialShopifyStore.findFirst({
        where: { organizationId, customerId },
        select: { id: true, currency: true },
      }),
    ]);

    const goalsConfig = parsePortalGoals(customer?.portalGoals);
    const showSpend = isPortalAdSpendVisible({
      hasChannels: integrations.length > 0,
      hasAds: metaAccounts.length > 0 || googleCount > 0,
      hasShopify: Boolean(shopify),
      hasLeadSources: true,
      hasWhatsApp: false,
      portalTabs: parsePortalTabsConfig(customer?.portalTabs),
    });

    const integrationIds = integrations.map((row) => row.id);
    const channelById = new Map(integrations.map((row) => [row.id, row]));
    const metaIds = metaAccounts.map((row) => row.id);
    const currency = metaAccounts[0]?.currency ?? shopify?.currency ?? 'INR';
    const nf = new Intl.NumberFormat('en-IN');

    const [
      postsDue,
      waitingApproval,
      waitingDocuments,
      leadsTotal,
      inboxWaiting,
      followerRows,
      spend30Rows,
      spendMonthRows,
      posts,
      postsThisMonth,
      leadsMonth,
      campaignsLive,
      requestsMonth,
      salesMonth,
    ] = await Promise.all([
      // One post on two channels is two rows with the same group, and one post for the client.
      prisma.socialPost.findMany({
        where: {
          organizationId,
          customerId,
          deletedAt: null,
          state: 'QUEUE',
          publishDate: { gte: now, lte: weekAhead },
        },
        distinct: ['group'],
        select: { group: true },
      }),
      prisma.socialPost.findMany({
        where: {
          organizationId,
          customerId,
          deletedAt: null,
          state: 'DRAFT',
          approvalStep: 'CLIENT',
        },
        distinct: ['group'],
        select: { group: true },
      }),
      prisma.socialClientDocument.count({
        where: {
          organizationId,
          customerId,
          deletedAt: null,
          status: 'WITH_CLIENT',
          sentVersionId: { not: null },
        },
      }),
      prisma.socialLead.count({
        where: { organizationId, customerId, createdAt: { gte: window.fromAt, lt: window.until } },
      }),
      countInboxWaiting(session),
      integrationIds.length
        ? prisma.socialInsightDaily.findMany({
            where: { integrationId: { in: integrationIds }, metric: 'followers' },
            orderBy: { date: 'desc' },
            distinct: ['integrationId'],
            select: { value: true },
          })
        : Promise.resolve([]),
      metaIds.length
        ? prisma.adInsightDaily.groupBy({
            by: ['adAccountId'],
            where: {
              adAccountId: { in: metaIds },
              level: 'campaign',
              date: { gte: window.from, lte: window.to },
            },
            _sum: { spend: true },
          })
        : Promise.resolve([]),
      metaIds.length
        ? prisma.adInsightDaily.groupBy({
            by: ['adAccountId'],
            where: {
              adAccountId: { in: metaIds },
              level: 'campaign',
              date: { gte: month.from, lte: month.to },
            },
            _sum: { spend: true },
          })
        : Promise.resolve([]),
      integrationIds.length
        ? prisma.socialExternalPost.findMany({
            where: {
              integrationId: { in: integrationIds },
              type: { in: PUBLISHED_POST_TYPE_VALUES },
            },
            orderBy: { publishedAt: 'desc' },
            take: 6,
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
            },
          })
        : Promise.resolve([]),
      countPublishedPosts(session, integrationIds, month.fromAt, timeZone),
      prisma.socialLead.count({
        where: { organizationId, customerId, createdAt: { gte: month.fromAt } },
      }),
      prisma.socialAdPlanItem.count({
        where: {
          organizationId,
          customerId,
          status: 'live',
          updatedAt: { gte: month.fromAt },
        },
      }),
      prisma.socialPortalRequest.count({
        where: { organizationId, customerId, createdAt: { gte: month.fromAt } },
      }),
      shopify
        ? prisma.shopifyDailyMetric.aggregate({
            where: { organizationId, customerId, date: { gte: month.from, lte: month.to } },
            _sum: { sales: true, orders: true },
          })
        : Promise.resolve(null),
    ]);

    const followersTotal = followerRows.reduce((sum, row) => sum + Number(row.value), 0);
    const followers = followerRows.length ? followersTotal : null;
    const spendParts = (rows: typeof spend30Rows) =>
      moneyParts(
        metaAccounts.map(({ id, currency }) => ({
          currency,
          amount: Number(rows.find((row) => row.adAccountId === id)?._sum.spend ?? 0),
        }))
      );
    const spend30d = spendParts(spend30Rows);
    const spendThisMonth = spendParts(spendMonthRows);

    const stats: PortalOverviewStat[] = [
      {
        id: 'postsDue',
        label: 'Posts in the next 7 days',
        value: formatCount(postsDue.length),
        href: `${PORTAL_BASE_PATH}/content`,
      },
      {
        id: 'waitingApproval',
        label: 'Waiting for your OK',
        value: formatCount(waitingApproval.length + waitingDocuments),
        href: `${PORTAL_BASE_PATH}/content`,
      },
      {
        id: 'leads',
        label: 'Leads saved here (30d)',
        value: formatCount(leadsTotal),
        href: `${PORTAL_BASE_PATH}/leads`,
      },
      {
        id: 'inboxWaiting',
        label: 'Messages waiting for a reply',
        value: formatCount(inboxWaiting),
        href: `${PORTAL_BASE_PATH}/inbox`,
      },
    ];

    if (showSpend) {
      stats.push({
        id: 'spend30d',
        label: 'Meta ad spend (30d)',
        value: spend30d.length ? formatMoneyParts(spend30d) : '—',
        href: `${PORTAL_BASE_PATH}/ads`,
      });
    }

    stats.push({
      id: 'followers',
      label: 'Followers',
      value: formatCount(followers),
      href: `${PORTAL_BASE_PATH}/analytics`,
    });

    const recentPosts: PortalOverviewRecentPost[] = posts.map((post) => {
      const channel = channelById.get(post.integrationId);
      return {
        id: post.id,
        caption: post.caption,
        permalink: post.permalink,
        thumbnailUrl: post.thumbnailUrl,
        publishedAt: post.publishedAt.toISOString(),
        likes: post.likes ?? 0,
        comments: post.comments ?? 0,
        reach: post.reach,
        channelName: channel?.name ?? 'Channel',
        channelPicture: channel?.picture ?? null,
      };
    });

    const thisMonth: PortalMonthHighlight[] = [];
    if (postsThisMonth > 0) {
      thisMonth.push({
        id: 'posts',
        label: 'Posts published',
        value: nf.format(postsThisMonth),
      });
    }
    if (campaignsLive > 0) {
      thisMonth.push({
        id: 'campaigns',
        label: 'Campaigns went live',
        value: nf.format(campaignsLive),
      });
    }
    if (leadsMonth > 0) {
      thisMonth.push({
        id: 'leads',
        label: 'New leads',
        value: nf.format(leadsMonth),
      });
    }
    if (salesMonth && (salesMonth._sum.orders ?? 0) > 0) {
      thisMonth.push({
        id: 'orders',
        label: 'Store orders',
        value: nf.format(salesMonth._sum.orders ?? 0),
      });
    }
    if (requestsMonth > 0) {
      thisMonth.push({
        id: 'requests',
        label: 'Requests you sent',
        value: nf.format(requestsMonth),
      });
    }
    if (showSpend && spendThisMonth.some((part) => part.amount > 0)) {
      thisMonth.push({
        id: 'spend',
        label: 'Meta ad spend this month',
        value: formatMoneyParts(spendThisMonth),
      });
    }

    const goals: PortalGoalProgress[] = [];
    if (typeof goalsConfig.leadsPerMonth === 'number' && goalsConfig.leadsPerMonth > 0) {
      goals.push({
        id: 'leads',
        label: 'Leads this month',
        current: leadsMonth,
        target: goalsConfig.leadsPerMonth,
        unit: 'count',
      });
    }
    if (typeof goalsConfig.postsPerMonth === 'number' && goalsConfig.postsPerMonth > 0) {
      goals.push({
        id: 'posts',
        label: 'Posts this month',
        current: postsThisMonth,
        target: goalsConfig.postsPerMonth,
        unit: 'count',
      });
    }
    if (
      showSpend &&
      // One budget cannot be measured against two currencies.
      spendThisMonth.length < 2 &&
      typeof goalsConfig.adBudgetPerMonth === 'number' &&
      goalsConfig.adBudgetPerMonth > 0
    ) {
      goals.push({
        id: 'budget',
        label: 'Ad budget this month',
        current: spendThisMonth[0]?.amount ?? 0,
        target: goalsConfig.adBudgetPerMonth,
        unit: 'money',
        currency,
      });
    }

    return {
      range: { from: window.fromDay, to: window.toDay },
      hasChannels: integrations.length > 0,
      hasAnything:
        integrations.length + metaAccounts.length + googleCount > 0 || Boolean(shopify),
      stats,
      recentPosts,
      thisMonth,
      goals,
      goalsConfig,
    };
  },
};
