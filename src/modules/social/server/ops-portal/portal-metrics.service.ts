import 'server-only';
import { getServerEnv } from '@/shared/lib/env';
import { resolveTimeZone, zonedMidnight } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';

export type PortalPlatform =
  | 'instagram'
  | 'facebook'
  | 'linkedin'
  | 'youtube'
  | 'meta_ads'
  | 'google_ads'
  | 'other';

export function platformForProvider(provider: string): PortalPlatform {
  if (provider.startsWith('instagram')) return 'instagram';
  if (provider.startsWith('facebook')) return 'facebook';
  if (provider.startsWith('linkedin')) return 'linkedin';
  if (provider.startsWith('youtube')) return 'youtube';
  return 'other';
}

interface PlatformMetrics {
  platform: PortalPlatform;
  impressions: number;
  reach: number;
  clicks: number;
  spend: number;
  conversions: number;
  engagement: number;
  followersGained: number;
}

const empty = (platform: PortalPlatform): PlatformMetrics => ({
  platform,
  impressions: 0,
  reach: 0,
  clicks: 0,
  spend: 0,
  conversions: 0,
  engagement: 0,
  followersGained: 0,
});

type DailyMetric = 'reach' | 'impressions' | 'website_clicks';

async function organicMetrics(
  organizationId: string,
  customerId: string,
  days: { gte: Date; lte: Date },
  instants: { gte: Date; lt: Date },
  into: Map<PortalPlatform, PlatformMetrics>
) {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId, customerId, deletedAt: null },
    select: { id: true, providerIdentifier: true },
  });
  if (channels.length === 0) return;
  const ids = channels.map((channel) => channel.id);

  const [daily, posts] = await Promise.all([
    prisma.socialInsightDaily.findMany({
      where: {
        integrationId: { in: ids },
        date: days,
        metric: { in: ['reach', 'impressions', 'website_clicks', 'followers'] },
      },
      select: { integrationId: true, metric: true, value: true, date: true },
      orderBy: { date: 'asc' },
    }),
    prisma.socialExternalPost.findMany({
      where: { integrationId: { in: ids }, publishedAt: instants },
      select: {
        integrationId: true,
        likes: true,
        comments: true,
        shares: true,
        saves: true,
        reach: true,
        impressions: true,
        engagement: true,
        clicks: true,
      },
    }),
  ]);

  for (const channel of channels) {
    const rows = daily.filter((row) => row.integrationId === channel.id);
    const channelPosts = posts.filter((post) => post.integrationId === channel.id);
    if (rows.length === 0 && channelPosts.length === 0) continue;

    const platform = platformForProvider(channel.providerIdentifier);
    const total = into.get(platform) ?? empty(platform);
    into.set(platform, total);

    // Account-level daily numbers where we have them, otherwise the sum over posts in the range.
    const fromDaily = (metric: DailyMetric, fallback: number) => {
      const values = rows.filter((row) => row.metric === metric);
      return values.length
        ? values.reduce((sum, row) => sum + Number(row.value), 0)
        : fallback;
    };
    const fromPosts = (pick: (post: (typeof channelPosts)[number]) => number | null) =>
      channelPosts.reduce((sum, post) => sum + (pick(post) ?? 0), 0);

    total.reach += fromDaily('reach', fromPosts((post) => post.reach));
    total.impressions += fromDaily('impressions', fromPosts((post) => post.impressions));
    total.clicks += fromDaily('website_clicks', fromPosts((post) => post.clicks));
    total.engagement += fromPosts(
      (post) =>
        post.engagement ??
        (post.likes ?? 0) + (post.comments ?? 0) + (post.shares ?? 0) + (post.saves ?? 0)
    );

    // `followers` is a daily total, so the gain is last minus first inside the range.
    const followers = rows.filter((row) => row.metric === 'followers');
    if (followers.length > 1) {
      total.followersGained +=
        Number(followers[followers.length - 1].value) - Number(followers[0].value);
    }
  }
}

async function metaAdsMetrics(
  organizationId: string,
  customerId: string,
  days: { gte: Date; lte: Date },
  into: Map<PortalPlatform, PlatformMetrics>
) {
  const accounts = await prisma.adAccount.findMany({
    where: { organizationId, customerId, isAgencyAccount: false },
    select: { id: true },
  });
  if (accounts.length === 0) return;
  const totals = await prisma.adInsightDaily.aggregate({
    where: { adAccountId: { in: accounts.map((row) => row.id) }, level: 'campaign', date: days },
    _count: { _all: true },
    _sum: { spend: true, impressions: true, reach: true, clicks: true, leads: true, purchases: true },
  });
  if (totals._count._all === 0) return;
  into.set('meta_ads', {
    ...empty('meta_ads'),
    spend: Number(totals._sum.spend ?? 0),
    impressions: Number(totals._sum.impressions ?? 0),
    reach: Number(totals._sum.reach ?? 0),
    clicks: totals._sum.clicks ?? 0,
    conversions: (totals._sum.leads ?? 0) + (totals._sum.purchases ?? 0),
  });
}

export const portalMetricsService = {
  async forClient(organizationId: string, customerId: string, from: string, to: string) {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { id: true, organization: { select: { timeZone: true } } },
    });
    if (!customer) throw new HttpError(404, 'Client not found');

    // DATE columns compare as UTC midnight; timestamps use the organization's calendar days.
    const days = { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) };
    const zone = resolveTimeZone(customer.organization.timeZone);
    const midnight = (date: string, plus = 0) => {
      const [y, m, d] = date.split('-').map(Number);
      return zonedMidnight(y, m, d + plus, zone);
    };
    const instants = { gte: midnight(from), lt: midnight(to, 1) };

    const platforms = new Map<PortalPlatform, PlatformMetrics>();
    await organicMetrics(organizationId, customerId, days, instants, platforms);
    await metaAdsMetrics(organizationId, customerId, days, platforms);
    // Google Ads is read live from Google and never stored, so it is not listed.

    const posts = { organizationId, customerId, deletedAt: null, parentPostId: null };
    const inRange = { ...posts, publishDate: instants };
    const [published, scheduled, pendingApproval, failed] = await Promise.all([
      prisma.socialPost.count({ where: { ...inRange, state: 'PUBLISHED' } }),
      prisma.socialPost.count({ where: { ...inRange, state: 'QUEUE' } }),
      prisma.socialPost.count({
        where: { ...inRange, state: 'DRAFT', approvalStep: { in: ['INTERNAL', 'CLIENT'] } },
      }),
      prisma.socialPost.count({ where: { ...inRange, state: 'ERROR' } }),
    ]);

    const base = getServerEnv().APP_URL.replace(/\/+$/, '');
    return {
      customerId,
      from,
      to,
      platforms: [...platforms.values()],
      posts: { published, scheduled, pendingApproval, failed },
      reportUrl: `${base}/dashboard/social/analytics?client=${encodeURIComponent(customerId)}`,
    };
  },
};
