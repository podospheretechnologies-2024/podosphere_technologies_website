import 'server-only';
import { dayWindow, lastDays } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { isPortalAdSpendVisible } from '../../config/portal-tabs';
import { roas } from '../growth/growth-metrics';
import { ga4Service } from '../growth/ga4.service';
import { roasStartDay } from '../growth/roas-start';
import { shopifyService } from '../growth/shopify.service';
import { oneCurrency } from '../../lib/money-parts';
import type { PortalSession } from '../approvals/approval.service';
import { portalTabsService } from './portal-tabs.service';

export type PortalSalesDay = {
  date: string;
  orders: number;
  sales: number;
  spend: number | null;
};

export type PortalShopifySummary = {
  connected: boolean;
  shopName: string | null;
  currency: string;
  since: string;
  until: string;
  showSpend: boolean;
  totals: {
    orders: number;
    sales: number;
    spend: number | null;
    roas: number | null;
    /** Set when the ROAS starts later than the range: the first day with sales and ad spend. */
    roasSince: string | null;
    aov: number | null;
  };
  days: PortalSalesDay[];
};

/** Portal-safe GA4 website block — no property ids, tokens, or breakdown dumps. */
export type PortalWebsiteSummary = {
  connected: boolean;
  propertyName: string | null;
  sessions: number;
  users: number;
  conversions: number;
  days: number;
  since: string | null;
  until: string | null;
};

export type PortalSalesSummary = {
  shopify: PortalShopifySummary;
  /** null when this client has no GA4 property assigned. */
  website: PortalWebsiteSummary | null;
};

/**
 * Client-portal Growth (tab id `sales`): Shopify daily metrics + GA4 website
 * for this session's client only. Ad spend (for ROAS) only when `adSpendVisible` is on.
 */
export const portalSalesService = {
  async summary(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>,
    range?: { from: string; to: string }
  ): Promise<PortalSalesSummary> {
    const timeZone = await orgTimeZone(session.organizationId);
    const window = range ? dayWindow(range.from, range.to, timeZone) : lastDays(30, timeZone);
    const date = { gte: window.from, lte: window.to };

    const [store, flags, storeRows, metaAccounts, ga4] = await Promise.all([
      shopifyService.get(session.organizationId, session.customerId),
      portalTabsService.getClientFlags(session.organizationId, session.customerId),
      prisma.shopifyDailyMetric.findMany({
        where: {
          organizationId: session.organizationId,
          customerId: session.customerId,
          date,
        },
        orderBy: { date: 'asc' },
        select: { date: true, orders: true, sales: true },
      }),
      prisma.adAccount.findMany({
        where: {
          organizationId: session.organizationId,
          customerId: session.customerId,
          isAgencyAccount: false,
        },
        select: { id: true, currency: true },
      }),
      ga4Service.website(session.organizationId, session.customerId),
    ]);

    const showSpend = isPortalAdSpendVisible(flags);
    const accountIds = metaAccounts.map((row) => row.id);
    // Spend stands next to the sales here, so it is only added up in the store's own currency.
    const sameMoney =
      metaAccounts.length === 0 || oneCurrency(metaAccounts) === (store.currency || 'INR');

    let spendByDay = new Map<string, number>();
    const addSpend = showSpend && sameMoney;
    let totalSpend: number | null = addSpend ? 0 : null;

    let roasStart: string | null = null;
    if (addSpend && accountIds.length > 0) {
      const [adRows, startDay] = await Promise.all([
        prisma.adInsightDaily.groupBy({
          by: ['date'],
          where: {
            adAccountId: { in: accountIds },
            level: 'campaign',
            date,
          },
          _sum: { spend: true },
        }),
        roasStartDay(session.organizationId, session.customerId, accountIds),
      ]);
      roasStart = startDay && startDay > window.fromDay ? startDay : null;
      spendByDay = new Map(
        adRows.map((row) => [row.date.toISOString().slice(0, 10), Number(row._sum.spend ?? 0)])
      );
      totalSpend = [...spendByDay.values()].reduce((sum, value) => sum + value, 0);
      totalSpend = Math.round(totalSpend * 100) / 100;
    }

    const days: PortalSalesDay[] = storeRows.map((row) => {
      const date = row.date.toISOString().slice(0, 10);
      return {
        date,
        orders: row.orders,
        sales: Number(row.sales),
        spend: addSpend ? (spendByDay.get(date) ?? 0) : null,
      };
    });

    const from = roasStart ?? window.fromDay;
    const salesWithSpend = days.reduce((sum, day) => sum + (day.date < from ? 0 : day.sales), 0);
    const spendWithSales = [...spendByDay].reduce(
      (sum, [day, value]) => sum + (day < from ? 0 : value),
      0
    );
    const shopRoas = roas(salesWithSpend, spendWithSales);

    const orders = days.reduce((sum, day) => sum + day.orders, 0);
    const sales = Math.round(days.reduce((sum, day) => sum + day.sales, 0) * 100) / 100;

    const shopify: PortalShopifySummary = {
      connected: store.connected,
      shopName: store.shopName,
      currency: store.currency || 'INR',
      since: window.fromDay,
      until: window.toDay,
      showSpend,
      totals: {
        orders,
        sales,
        spend: totalSpend,
        roas: shopRoas,
        roasSince: shopRoas == null ? null : roasStart,
        aov: orders > 0 ? Math.round((sales / orders) * 100) / 100 : null,
      },
      days,
    };

    let website: PortalWebsiteSummary | null = null;
    if (ga4.property) {
      const totals = ga4.snapshot?.totals;
      const periodStart = ga4.snapshot?.periodStart ?? null;
      const periodEnd = ga4.snapshot?.periodEnd ?? null;
      let periodDays = 30;
      if (periodStart && periodEnd) {
        const startMs = Date.parse(periodStart);
        const endMs = Date.parse(periodEnd);
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
          periodDays = Math.round((endMs - startMs) / 86_400_000) + 1;
        }
      }
      website = {
        connected: true,
        propertyName: ga4.property.displayName,
        sessions: totals?.sessions ?? 0,
        users: totals?.totalUsers ?? 0,
        conversions: totals?.purchases ?? 0,
        days: periodDays,
        since: periodStart,
        until: periodEnd,
      };
    }

    return { shopify, website };
  },
};
