import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { addLocalDays, fromLocal, type LocalDate } from '@/shared/lib/zoned-time';
import {
  singleAssignedCustomerId,
  socialCustomerIdWhere,
  type ClientScope,
} from '@/shared/server/client-scope';
import type {
  BlogsInsight,
  ClientInsights,
  GoogleAdsInsight,
  InsightsResponse,
  MetaAdsAccountInsight,
  MetaAdsInsight,
  ShopifyInsight,
  SocialChannelInsight,
  SocialInsight,
  WebsiteInsight,
} from '../../types/insights';
import { DAILY_METRICS } from '../../config/daily-metrics';
import { DAILY_NUMBER_PROVIDERS, isMetaChannel } from '../../config/channel-traits';
import { contactEvents } from '../../lib/ga4-contacts';
import { ADS_HIDDEN } from '../../lib/insights';
import { dayIn } from '../../lib/portal-calendar';
import { mayBeLive } from '../../lib/publish-error';
import type { Ga4EventRow, Ga4PageRow } from '../growth/ga4.client';
import { dayToDate, roas, shiftDay } from '../growth/growth-metrics';
import type { GoogleNumbers } from '../google-ads/google-ads-sync';
import { sourceState } from './source-state';

const NO_ROWS = 'No numbers saved for these dates yet.';
/** How far back to look for the newest saved rows, so old history is not read each time. */
const RECENT_DAYS = 90;
/** Older failed posts are past saving, so Home stops asking about them. */
const FAILED_POST_DAYS = 30;
const SUMMED_METRICS = DAILY_METRICS.map(({ key }) => key);

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Prisma Decimal / BigInt / number → number; null stays null. */
function toNum(value: { toString(): string } | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value.toString());
  return Number.isFinite(n) ? n : null;
}

/** Adds up what is there; null when nothing is there, so "no data" never turns into 0. */
function sumOf(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v != null);
  return known.length ? round2(known.reduce((a, b) => a + b, 0)) : null;
}

function latestIso(dates: (Date | null | undefined)[]): string | null {
  const known = dates.filter((d): d is Date => d != null);
  return known.length ? new Date(Math.max(...known.map((d) => d.getTime()))).toISOString() : null;
}

function localDate(day: string): LocalDate {
  const [year, month, date] = day.split('-').map(Number);
  return { year, month, day: date };
}

/** The first saved day when it is more than a day after the range starts, so a partial total says so. */
function savedFrom(firstDays: (Date | null | undefined)[], from: string): string | null {
  const days = firstDays
    .filter((d): d is Date => d != null)
    .map((d) => d.toISOString().slice(0, 10));
  const first = days.sort()[0];
  return first && first > shiftDay(from, 1) ? first : null;
}

function byKey<T>(rows: T[], key: (row: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k == null) continue;
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}

/**
 * One row per client with what each source has stored for the range. Reads the database only: no Meta,
 * Google or Shopify call is made here. Every query is limited to the organization and to the clients
 * in scope; accounts and channels are looked up that way first and their metrics by id after that.
 */
export async function insightsSummary(
  scope: ClientScope,
  range: { from: string; to: string; label: string },
  opts: { includeAds: boolean; timeZone: string }
): Promise<InsightsResponse> {
  const { organizationId } = scope;
  const mode = singleAssignedCustomerId(scope) ? 'client' : 'all';

  const customers = await prisma.socialCustomer.findMany({
    where: { organizationId, deletedAt: null, ...socialCustomerIdWhere(scope) },
    select: { id: true, name: true, clientType: true },
    orderBy: { name: 'asc' },
  });
  if (customers.length === 0) {
    return { range, mode, googleAdsConnected: null, clients: [] };
  }

  const ids = customers.map((c) => c.id);
  const owned = { organizationId, customerId: { in: ids } };
  const date = { gte: dayToDate(range.from), lte: dayToDate(range.to) };
  const publishedAt = {
    gte: fromLocal(localDate(range.from), 0, opts.timeZone),
    lt: fromLocal(addLocalDays(localDate(range.to), 1), 0, opts.timeZone),
  };
  const recent = { gte: dayToDate(shiftDay(new Date().toISOString().slice(0, 10), -RECENT_DAYS)) };

  const [
    adAccounts,
    googleConnection,
    googleAccounts,
    channels,
    stores,
    storeSums,
    properties,
    websiteSums,
    blogCounts,
    blogsInRange,
    latestBlogs,
    snapshots,
    failedRows,
  ] = await Promise.all([
    opts.includeAds
      ? prisma.adAccount.findMany({
          where: { ...owned, isAgencyAccount: false },
          select: { id: true, customerId: true, name: true, currency: true, refreshNeeded: true },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
    opts.includeAds
      ? prisma.socialGoogleAdsConnection.findUnique({
          where: { organizationId },
          select: { lastError: true },
        })
      : Promise.resolve(null),
    opts.includeAds
      ? prisma.socialGoogleAdsAccount.findMany({
          where: owned,
          select: { id: true, customerId: true, currency: true },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
    prisma.socialIntegration.findMany({
      where: {
        ...owned,
        providerIdentifier: { in: [...DAILY_NUMBER_PROVIDERS] },
        deletedAt: null,
        disabled: false,
        inBetweenSteps: false,
      },
      select: {
        id: true,
        customerId: true,
        name: true,
        providerIdentifier: true,
        refreshNeeded: true,
      },
      orderBy: { name: 'asc' },
    }),
    prisma.socialShopifyStore.findMany({
      where: owned,
      select: {
        customerId: true,
        shopDomain: true,
        currency: true,
        status: true,
        lastError: true,
        lastSyncedAt: true,
        trafficAvailable: true,
      },
    }),
    prisma.shopifyDailyMetric.groupBy({
      by: ['customerId'],
      where: { ...owned, date },
      _sum: { sales: true, orders: true, sessions: true },
      _min: { date: true },
    }),
    prisma.socialGa4Property.findMany({
      where: owned,
      select: {
        customerId: true,
        propertyId: true,
        displayName: true,
        currency: true,
        status: true,
        lastError: true,
        lastSyncedAt: true,
      },
    }),
    prisma.ga4DailyMetric.groupBy({
      by: ['customerId'],
      where: { ...owned, date },
      _sum: {
        sessions: true,
        totalUsers: true,
        newUsers: true,
        engagedSessions: true,
        purchases: true,
        revenue: true,
      },
      _min: { date: true },
    }),
    prisma.socialBlog.groupBy({
      by: ['customerId', 'status'],
      where: owned,
      _count: { _all: true },
    }),
    prisma.socialBlog.groupBy({
      by: ['customerId'],
      where: { ...owned, status: 'published', publishedAt },
      _count: { _all: true },
    }),
    prisma.socialBlog.findMany({
      where: { ...owned, status: 'published' },
      orderBy: { publishedAt: 'desc' },
      distinct: ['customerId'],
      select: { customerId: true, title: true, publishedUrl: true, publishedAt: true },
    }),
    mode === 'client'
      ? prisma.ga4TrafficSnapshot.findMany({
          where: owned,
          select: {
            customerId: true,
            propertyId: true,
            periodStart: true,
            periodEnd: true,
            pages: true,
            events: true,
          },
        })
      : Promise.resolve([]),
    // One row for every channel a post failed on, the newest post first.
    prisma.socialPost.findMany({
      where: {
        ...owned,
        state: 'ERROR',
        parentPostId: null,
        deletedAt: null,
        integration: { deletedAt: null },
        publishDate: { gte: new Date(Date.now() - FAILED_POST_DAYS * 24 * 60 * 60 * 1000) },
      },
      orderBy: [{ publishDate: 'desc' }, { group: 'asc' }],
      select: {
        customerId: true,
        group: true,
        publishDate: true,
        error: true,
        integration: { select: { name: true, providerIdentifier: true } },
      },
    }),
  ]);

  const adAccountIds = adAccounts.map((a) => a.id);
  const channelIds = channels.map((c) => c.id);
  const [googleReads, adSums, adSyncs, followerRows, channelSums] = await Promise.all([
    googleAccounts.length
      ? prisma.socialSavedAnswer.findMany({
          where: {
            organizationId,
            provider: 'google_ads',
            accountId: { in: googleAccounts.map((a) => a.id) },
            kind: 'sync',
            key: 'numbers',
          },
          select: { accountId: true, readAt: true, payload: true },
        })
      : Promise.resolve([]),
    adAccountIds.length
      ? prisma.adInsightDaily.groupBy({
          by: ['adAccountId'],
          where: { adAccountId: { in: adAccountIds }, level: 'campaign', date },
          _sum: {
            spend: true,
            impressions: true,
            clicks: true,
            leads: true,
            purchases: true,
            purchaseValue: true,
          },
          _min: { date: true },
        })
      : Promise.resolve([]),
    // The last sync does not depend on the chosen dates.
    adAccountIds.length
      ? prisma.adInsightDaily.groupBy({
          by: ['adAccountId'],
          where: { adAccountId: { in: adAccountIds }, level: 'campaign', date: recent },
          _max: { fetchedAt: true },
        })
      : Promise.resolve([]),
    channelIds.length
      ? prisma.socialInsightDaily.findMany({
          where: { integrationId: { in: channelIds }, metric: 'followers', date: recent },
          orderBy: { date: 'desc' },
          distinct: ['integrationId'],
          select: { integrationId: true, value: true, fetchedAt: true },
        })
      : Promise.resolve([]),
    channelIds.length
      ? prisma.socialInsightDaily.groupBy({
          by: ['integrationId', 'metric'],
          where: { integrationId: { in: channelIds }, metric: { in: SUMMED_METRICS }, date },
          _sum: { value: true },
          _min: { date: true },
          _max: { fetchedAt: true },
        })
      : Promise.resolve([]),
  ]);

  const accountsByClient = byKey(adAccounts, (a) => a.customerId);
  const adSumByAccount = new Map(adSums.map((r) => [r.adAccountId, r]));
  const adSyncByAccount = new Map(adSyncs.map((r) => [r.adAccountId, r._max.fetchedAt]));
  const googleReadByAccount = new Map(googleReads.map((r) => [r.accountId, r]));
  const channelsByClient = byKey(channels, (c) => c.customerId);
  const followersByChannel = new Map(followerRows.map((r) => [r.integrationId, r]));
  const sumsByChannel = byKey(channelSums, (r) => r.integrationId);
  const blogCountsByClient = byKey(blogCounts, (r) => r.customerId);

  function metaAds(customerId: string, clientName: string): MetaAdsInsight {
    const accounts: MetaAdsAccountInsight[] = (accountsByClient.get(customerId) ?? []).map((a) => {
      const sum = adSumByAccount.get(a.id)?._sum;
      const spend = toNum(sum?.spend);
      const purchaseValue = toNum(sum?.purchaseValue);
      return {
        id: a.id,
        name: a.name,
        currency: a.currency,
        needsReconnect: a.refreshNeeded,
        spend,
        impressions: toNum(sum?.impressions),
        clicks: toNum(sum?.clicks),
        leads: toNum(sum?.leads),
        purchases: toNum(sum?.purchases),
        purchaseValue,
        roas: roas(purchaseValue, spend),
      };
    });
    const expired = accounts.filter((a) => a.needsReconnect).map((a) => a.name);
    const state = sourceState({
      hidden: !opts.includeAds,
      connected: accounts.length > 0,
      error: expired.length > 0,
      hasRows: accounts.some((a) => a.spend != null),
    });
    const reason = {
      ok: null,
      no_data: NO_ROWS,
      hidden: ADS_HIDDEN,
      not_connected: `No Meta ad account is linked to ${clientName}.`,
      error: `The Meta login expired for ${expired.join(', ')}. Reconnect it.`,
    }[state];
    // Never add rupees to dollars: with mixed currencies only the per-account money is shown.
    const oneCurrency = new Set(accounts.map((a) => a.currency)).size === 1;
    const spend = oneCurrency ? sumOf(accounts.map((a) => a.spend)) : null;
    const purchaseValue = oneCurrency ? sumOf(accounts.map((a) => a.purchaseValue)) : null;
    return {
      state,
      reason,
      lastSyncedAt: latestIso(accounts.map((a) => adSyncByAccount.get(a.id))),
      savedFrom: savedFrom(
        accounts.map((a) => adSumByAccount.get(a.id)?._min.date),
        range.from
      ),
      currency: oneCurrency ? (accounts[0]?.currency ?? null) : null,
      accounts,
      spend,
      impressions: sumOf(accounts.map((a) => a.impressions)),
      clicks: sumOf(accounts.map((a) => a.clicks)),
      leads: sumOf(accounts.map((a) => a.leads)),
      purchases: sumOf(accounts.map((a) => a.purchases)),
      purchaseValue,
      roas: roas(purchaseValue, spend),
    };
  }

  function googleAds(customerId: string, clientName: string): GoogleAdsInsight {
    const linked = googleAccounts.filter((a) => a.customerId === customerId);
    const accounts = linked.length;
    const loginError = googleConnection?.lastError ?? null;
    const state = sourceState({
      hidden: !opts.includeAds,
      connected: Boolean(googleConnection) && accounts > 0,
      error: Boolean(loginError),
      hasRows: true,
    });
    const reason = {
      ok: null,
      no_data: NO_ROWS,
      hidden: ADS_HIDDEN,
      not_connected: !googleConnection
        ? 'Google Ads is not connected.'
        : loginError
          ? `No Google Ads account is linked to ${clientName}. Google says: ${loginError}`
          : `No Google Ads account is linked to ${clientName}.`,
      error: loginError,
    }[state];
    const reads = linked.map((a) => googleReadByAccount.get(a.id));
    const readAt = reads.map((r) => r?.readAt ?? null);
    const complete = reads.flatMap((r) => (r?.payload as GoogleNumbers | null)?.from ?? []);
    const first = complete.sort().at(-1);
    return {
      state,
      reason,
      // The oldest one, and nothing while one of them was never read.
      lastSyncedAt: readAt.some((at) => at === null)
        ? null
        : (readAt
            .map((at) => at!.toISOString())
            .sort()
            .at(0) ?? null),
      savedFrom: first && first > range.from ? first : null,
      accounts,
      currency: linked[0]?.currency ?? null,
    };
  }

  function social(customerId: string, clientName: string): SocialInsight {
    const rows = channelsByClient.get(customerId) ?? [];
    const list: SocialChannelInsight[] = rows.map((c) => {
      const sums = sumsByChannel.get(c.id) ?? [];
      const metric = (key: string) => toNum(sums.find((r) => r.metric === key)?._sum.value);
      return {
        id: c.id,
        name: c.name,
        provider: c.providerIdentifier,
        needsReconnect: c.refreshNeeded,
        followers: toNum(followersByChannel.get(c.id)?.value),
        savedFrom: savedFrom(
          sums.map((r) => r._min.date),
          range.from
        ),
        reach: metric('reach'),
        impressions: metric('impressions'),
        profileViews: metric('profile_views'),
        websiteClicks: metric('website_clicks'),
        daily: Object.fromEntries(
          sums.flatMap((r) => {
            const value = toNum(r._sum.value);
            return value === null ? [] : [[r.metric, value] as const];
          })
        ),
      };
    });
    const expired = list.filter((c) => c.needsReconnect).map((c) => c.name);
    // The login of another platform is said at its own channel; it does not break what works.
    const isBroken =
      rows.some((c) => c.refreshNeeded && isMetaChannel(c)) || expired.length === rows.length;
    const state = sourceState({
      connected: list.length > 0,
      error: isBroken,
      hasRows: rows.some((c) => sumsByChannel.has(c.id) || followersByChannel.has(c.id)),
    });
    const reason = {
      ok: null,
      hidden: null,
      no_data: NO_ROWS,
      not_connected: `No Instagram or Facebook page is connected for ${clientName}.`,
      error: `The login expired for ${expired.join(', ')}. Reconnect it.`,
    }[state];
    return {
      state,
      reason,
      lastSyncedAt: latestIso(
        rows.flatMap((c) => [
          followersByChannel.get(c.id)?.fetchedAt,
          ...(sumsByChannel.get(c.id) ?? []).map((r) => r._max.fetchedAt),
        ])
      ),
      savedFrom: savedFrom(
        rows.flatMap((c) => (sumsByChannel.get(c.id) ?? []).map((r) => r._min.date)),
        range.from
      ),
      channels: list,
    };
  }

  function shopify(customerId: string, clientType: string | null): ShopifyInsight {
    const store = stores.find((s) => s.customerId === customerId);
    const row = store ? storeSums.find((s) => s.customerId === customerId) : undefined;
    const sum = row?._sum;
    const sales = toNum(sum?.sales);
    const orders = toNum(sum?.orders);
    const state = sourceState({
      connected: Boolean(store),
      error: store?.status === 'error',
      hasRows: Boolean(sum),
    });
    const reason = {
      ok: null,
      hidden: null,
      no_data: NO_ROWS,
      not_connected:
        clientType === 'website' || clientType === 'leads'
          ? 'No Shopify store is linked. A website or lead client does not need one.'
          : 'No Shopify store is linked.',
      error: store?.lastError
        ? `The Shopify sync is failing: ${store.lastError}`
        : 'The Shopify sync is failing. Connect the store again.',
    }[state];
    return {
      state,
      reason,
      lastSyncedAt: store?.lastSyncedAt?.toISOString() ?? null,
      savedFrom: savedFrom([row?._min.date], range.from),
      shopDomain: store?.shopDomain ?? null,
      currency: store?.currency ?? null,
      sales,
      orders,
      aov: sales != null && orders ? round2(sales / orders) : null,
      sessions: store?.trafficAvailable ? toNum(sum?.sessions) : null,
    };
  }

  function lastSnapshot(customerId: string, propertyId?: string): WebsiteInsight['last30Days'] {
    const row = snapshots.find((s) => s.customerId === customerId && s.propertyId === propertyId);
    if (!row?.pages || !row.events) return null;
    return {
      from: row.periodStart.toISOString().slice(0, 10),
      to: row.periodEnd.toISOString().slice(0, 10),
      formLeads: contactEvents(row.events as unknown as Ga4EventRow[]).formLeads,
      topPages: (row.pages as unknown as Ga4PageRow[])
        .slice(0, 3)
        .map(({ path, views }) => ({ path, views })),
    };
  }

  function website(customerId: string): WebsiteInsight {
    const property = properties.find((p) => p.customerId === customerId);
    const row = property ? websiteSums.find((s) => s.customerId === customerId) : undefined;
    const sum = row?._sum;
    const state = sourceState({
      connected: Boolean(property),
      error: property?.status === 'error',
      hasRows: Boolean(sum),
    });
    const reason = {
      ok: null,
      hidden: null,
      no_data: NO_ROWS,
      not_connected: 'Google Analytics is not linked for this client.',
      error: property?.lastError
        ? `The Google Analytics sync is failing: ${property.lastError}`
        : 'The Google Analytics sync is failing. Link it again.',
    }[state];
    return {
      state,
      reason,
      lastSyncedAt: property?.lastSyncedAt?.toISOString() ?? null,
      savedFrom: savedFrom([row?._min.date], range.from),
      propertyName: property?.displayName ?? null,
      currency: property?.currency ?? null,
      sessions: toNum(sum?.sessions),
      users: toNum(sum?.totalUsers),
      newUsers: toNum(sum?.newUsers),
      engagedSessions: toNum(sum?.engagedSessions),
      purchases: toNum(sum?.purchases),
      revenue: toNum(sum?.revenue),
      last30Days: lastSnapshot(customerId, property?.propertyId),
    };
  }

  function blogs(customerId: string): BlogsInsight {
    const rows = blogCountsByClient.get(customerId) ?? [];
    const count = (...statuses: string[]) =>
      rows.filter((r) => statuses.includes(r.status)).reduce((n, r) => n + r._count._all, 0);
    const latest = latestBlogs.find((b) => b.customerId === customerId);
    const numbers = {
      ideas: count('idea'),
      drafts: count('draft', 'changes'),
      approved: count('approved'),
      published: count('published'),
    };
    const any = Object.values(numbers).some((n) => n > 0);
    return {
      state: any ? 'ok' : 'no_data',
      reason: any ? null : 'No blogs yet.',
      // Blogs are written in this app, so there is no outside sync to date.
      lastSyncedAt: null,
      savedFrom: null,
      ...numbers,
      publishedInRange: blogsInRange.find((r) => r.customerId === customerId)?._count._all ?? 0,
      lastPublished: latest
        ? {
            title: latest.title,
            url: latest.publishedUrl,
            at: latest.publishedAt?.toISOString() ?? null,
          }
        : null,
    };
  }

  function failedPosts(customerId: string): ClientInsights['failedPosts'] {
    const rows = failedRows.filter((row) => row.customerId === customerId);
    const newest = rows[0];
    if (!newest) return null;
    return {
      count: new Set(rows.map((row) => row.group)).size,
      lastDay: dayIn(opts.timeZone, newest.publishDate),
      lastChannels: rows
        .filter((row) => row.group === newest.group)
        .map(({ integration, error }) => ({
          provider: integration.providerIdentifier,
          name: integration.name,
          mayBeLive: mayBeLive(error),
        })),
    };
  }

  const clients: ClientInsights[] = customers.map((c) => ({
    id: c.id,
    name: c.name,
    clientType: c.clientType,
    metaAds: metaAds(c.id, c.name),
    googleAds: googleAds(c.id, c.name),
    social: social(c.id, c.name),
    shopify: shopify(c.id, c.clientType),
    website: website(c.id),
    blogs: blogs(c.id),
    failedPosts: failedPosts(c.id),
  }));

  return {
    range,
    mode,
    googleAdsConnected: opts.includeAds ? Boolean(googleConnection) : null,
    clients,
  };
}
