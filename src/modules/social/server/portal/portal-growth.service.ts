import 'server-only';
import { dayWindow } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { isPortalAdSpendVisible } from '../../config/portal-tabs';
import { getSettings, resolveRange } from '../growth/growth.service';
import { DEFAULT_TARGET_CPL, roas, sessionsInRange } from '../growth/growth-metrics';
import { moneyParts, oneCurrency, type MoneyPart } from '../../lib/money-parts';
import type { PortalSession } from '../approvals/approval.service';
import { portalTabsService } from './portal-tabs.service';
import {
  portalSalesService,
  type PortalSalesSummary,
  type PortalShopifySummary,
  type PortalWebsiteSummary,
} from './portal-sales.service';

export type PortalGrowthHero = {
  since: string;
  until: string;
  currency: string;
  /** Currency of the ad spend; null when the ad accounts differ. */
  adCurrency: string | null;
  storeConnected: boolean;
  /** B3: clear note when Shopify is missing but ads/GA4 still show. */
  storeNote: string | null;
  showSpend: boolean;
  /** Lead/website desk when Shopify is off and Meta leads (or ads) are the story. */
  websiteMode: boolean;
  /** The targets are null when ad spend is hidden: they say what a result may cost. */
  targetRoas: number | null;
  targetCpl: number | null;
  roas: number | null;
  /** First day of `roas` when sales and ad spend are not both saved for the whole range. */
  roasSince: string | null;
  cpl: number | null;
  onTarget: boolean | null;
  hasAds: boolean;
  kpis: {
    posts: number;
    orders: number | null;
    sales: number | null;
    aov: number | null;
    /** Null when hidden or in several currencies; `spendParts` has one amount per currency. */
    spend: number | null;
    spendParts: MoneyPart[];
    metaSpend: number | null;
    sessions: number | null;
    leads: number;
    purchases: number;
    pendingCampaigns: number;
    draftBlogs: number;
  };
  shopify: PortalShopifySummary;
  website: PortalWebsiteSummary | null;
};

export type PortalAdsDay = {
  date: string;
  spend: number | null;
  purchases: number;
  revenue: number | null;
  leads: number;
};

export type PortalAdsCampaign = {
  name: string;
  status: string;
  currency: string;
  spend: number | null;
  purchases: number;
  revenue: number | null;
  leads: number;
  roas: number | null;
};

export type PortalGrowthPerformance = {
  since: string;
  until: string;
  currency: string;
  adCurrency: string | null;
  storeConnected: boolean;
  storeNote: string | null;
  showSpend: boolean;
  shopify: PortalShopifySummary;
  ads: {
    connected: boolean;
    totals: {
      spend: number | null;
      spendParts: MoneyPart[];
      purchases: number;
      revenue: number | null;
      leads: number;
      roas: number | null;
    };
    days: PortalAdsDay[];
    campaigns: PortalAdsCampaign[];
  };
};

export type PortalGrowthOverview = {
  hero: PortalGrowthHero;
  performance: PortalGrowthPerformance;
  sales: PortalSalesSummary;
};

export const PORTAL_GROWTH_PRESETS = ['7d', '30d', 'month', 'life'] as const;
export type PortalGrowthPreset = (typeof PORTAL_GROWTH_PRESETS)[number];

/**
 * Client-portal Growth desk (tab id `sales`): hero KPIs + performance.
 * Org + customer only from session. Spend only when adSpendVisible.
 */
export const portalGrowthService = {
  async overview(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>,
    opts?: { preset?: PortalGrowthPreset }
  ): Promise<PortalGrowthOverview> {
    const org = session.organizationId;
    const customerId = session.customerId;
    const tz = await orgTimeZone(org);
    // The same dates as the team's Growth desk for the same button.
    const range = await resolveRange(org, customerId, opts?.preset ?? '30d', null, null, tz);
    const window = dayWindow(range.from, range.to, tz);
    const date = { gte: window.from, lte: window.to };

    const [
      sales,
      settings,
      flags,
      metaAccounts,
      publishedPosts,
      pendingAds,
      draftBlogs,
      storeDays,
      websiteDays,
    ] = await Promise.all([
      portalSalesService.summary(session, range),
      getSettings(org, customerId),
      portalTabsService.getClientFlags(org, customerId),
      prisma.adAccount.findMany({
        where: { organizationId: org, customerId, isAgencyAccount: false },
        select: { id: true, currency: true },
      }),
      // A post on two channels is two rows with the same group, and one post for the client.
      prisma.socialPost.findMany({
        where: {
          organizationId: org,
          customerId,
          deletedAt: null,
          parentPostId: null,
          state: 'PUBLISHED',
          publishDate: { gte: window.fromAt, lt: window.until },
        },
        distinct: ['group'],
        select: { group: true },
      }),
      prisma.socialAdPlanItem.count({
        where: { organizationId: org, customerId, status: 'pending' },
      }),
      prisma.socialBlog.count({
        // Not the ones the client sent back, and not a draft that has no text yet.
        where: { organizationId: org, customerId, status: 'draft', bodyHtml: { not: null } },
      }),
      prisma.shopifyDailyMetric.findMany({
        where: { organizationId: org, customerId, date },
        select: { date: true, sessions: true },
      }),
      prisma.ga4DailyMetric.findMany({
        where: { organizationId: org, customerId, date },
        select: { date: true, sessions: true },
      }),
    ]);

    const showSpend = isPortalAdSpendVisible(flags);
    const storeConnected = sales.shopify.connected;
    const storeNote = storeConnected
      ? null
      : 'Your store is not connected. You see ads and website numbers only.';

    const accountIds = metaAccounts.map((row) => row.id);
    const adCurrency = oneCurrency(metaAccounts);
    const currencyOf = (id: string) => metaAccounts.find((row) => row.id === id)?.currency ?? 'INR';
    let spendParts: MoneyPart[] = [];
    let adsDays: PortalAdsDay[] = [];
    let campaigns: PortalAdsCampaign[] = [];
    let adsSpend: number | null = showSpend ? 0 : null;
    let adsPurchases = 0;
    let adsRevenue: number | null = showSpend ? 0 : null;
    let adsLeads = 0;

    if (accountIds.length > 0) {
      const [dayRows, byCampaign] = await Promise.all([
        prisma.adInsightDaily.groupBy({
          by: ['date'],
          where: {
            adAccountId: { in: accountIds },
            level: 'campaign',
            date,
          },
          _sum: { spend: true, purchases: true, purchaseValue: true, leads: true },
        }),
        prisma.adInsightDaily.groupBy({
          by: ['adAccountId', 'entityId'],
          where: {
            adAccountId: { in: accountIds },
            level: 'campaign',
            date,
          },
          _sum: { spend: true, purchases: true, purchaseValue: true, leads: true },
        }),
      ]);

      adsDays = dayRows
        .map((row) => {
          const spend = Number(row._sum.spend ?? 0);
          const revenue = Number(row._sum.purchaseValue ?? 0);
          const purchases = row._sum.purchases ?? 0;
          const leads = row._sum.leads ?? 0;
          return {
            date: row.date.toISOString().slice(0, 10),
            spend: showSpend && adCurrency ? Math.round(spend * 100) / 100 : null,
            purchases,
            revenue: showSpend && adCurrency ? Math.round(revenue * 100) / 100 : null,
            leads,
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date));

      if (showSpend) {
        spendParts = moneyParts(
          byCampaign.map((row) => ({
            currency: currencyOf(row.adAccountId),
            amount: Number(row._sum.spend ?? 0),
          }))
        );
        // Rupees are never added to dollars.
        const total = (key: 'spend' | 'revenue') =>
          adCurrency
            ? Math.round(adsDays.reduce((sum, d) => sum + (d[key] ?? 0), 0) * 100) / 100
            : null;
        adsSpend = total('spend');
        adsRevenue = total('revenue');
      }
      adsPurchases = adsDays.reduce((sum, d) => sum + d.purchases, 0);
      adsLeads = adsDays.reduce((sum, d) => sum + d.leads, 0);

      const entities = byCampaign.length
        ? await prisma.adEntity.findMany({
            where: {
              adAccountId: { in: accountIds },
              level: 'campaign',
              externalId: { in: byCampaign.map((r) => r.entityId) },
            },
            select: { externalId: true, name: true, status: true },
          })
        : [];
      const nameBy = new Map(entities.map((e) => [e.externalId, e]));

      campaigns = byCampaign
        // A campaign that ran is shown also when the client may not see what it cost.
        .filter(
          ({ _sum }) => Number(_sum.spend ?? 0) > 0 || (_sum.purchases ?? 0) + (_sum.leads ?? 0) > 0
        )
        .sort((a, b) =>
          showSpend
            ? Number(b._sum.spend ?? 0) - Number(a._sum.spend ?? 0)
            : (b._sum.purchases ?? 0) +
              (b._sum.leads ?? 0) -
              ((a._sum.purchases ?? 0) + (a._sum.leads ?? 0))
        )
        .slice(0, 20)
        .map((row) => {
          const spend = Number(row._sum.spend ?? 0);
          const revenue = Number(row._sum.purchaseValue ?? 0);
          const purchases = row._sum.purchases ?? 0;
          const leads = row._sum.leads ?? 0;
          const meta = nameBy.get(row.entityId);
          return {
            name: meta?.name ?? 'Campaign',
            status: meta?.status ?? 'UNKNOWN',
            currency: currencyOf(row.adAccountId),
            spend: showSpend ? Math.round(spend * 100) / 100 : null,
            purchases,
            revenue: showSpend ? Math.round(revenue * 100) / 100 : null,
            leads,
            roas: showSpend ? roas(revenue, spend) : null,
          };
        });
    }

    const hasAds = accountIds.length > 0;
    const metaSpend = showSpend ? adsSpend : null;
    const heroRoas = showSpend
      ? storeConnected
        ? sales.shopify.totals.roas
        : roas(adsRevenue, adsSpend)
      : null;
    const targetRoas = settings.targetRoas;
    const targetCpl = settings.targetCpl ?? DEFAULT_TARGET_CPL;
    const cpl =
      showSpend && adsLeads > 0 && metaSpend != null && metaSpend > 0
        ? Math.round((metaSpend / adsLeads) * 100) / 100
        : null;
    const websiteMode = !storeConnected && (adsLeads > 0 || hasAds);

    const hero: PortalGrowthHero = {
      since: sales.shopify.since,
      until: sales.shopify.until,
      currency: sales.shopify.currency,
      adCurrency,
      storeConnected,
      storeNote,
      showSpend,
      websiteMode,
      targetRoas: showSpend ? targetRoas : null,
      targetCpl: showSpend ? targetCpl : null,
      roas: heroRoas,
      roasSince: storeConnected ? sales.shopify.totals.roasSince : null,
      cpl,
      onTarget: websiteMode
        ? cpl == null
          ? null
          : cpl <= targetCpl
        : heroRoas == null
          ? null
          : heroRoas >= targetRoas,
      hasAds,
      kpis: {
        posts: publishedPosts.length,
        orders: storeConnected ? sales.shopify.totals.orders : null,
        sales: storeConnected ? sales.shopify.totals.sales : null,
        aov: storeConnected ? sales.shopify.totals.aov : null,
        spend: showSpend ? adsSpend : null,
        spendParts,
        metaSpend,
        sessions: sessionsInRange(storeDays, websiteDays),
        leads: adsLeads,
        purchases: adsPurchases,
        pendingCampaigns: pendingAds,
        draftBlogs,
      },
      shopify: sales.shopify,
      website: sales.website,
    };

    const performance: PortalGrowthPerformance = {
      since: sales.shopify.since,
      until: sales.shopify.until,
      currency: sales.shopify.currency,
      adCurrency,
      storeConnected,
      storeNote,
      showSpend,
      shopify: sales.shopify,
      ads: {
        connected: accountIds.length > 0,
        totals: {
          spend: adsSpend,
          spendParts,
          purchases: adsPurchases,
          revenue: adsRevenue,
          leads: adsLeads,
          roas: showSpend ? roas(adsRevenue, adsSpend) : null,
        },
        days: adsDays,
        campaigns,
      },
    };

    return { hero, performance, sales };
  },
};
