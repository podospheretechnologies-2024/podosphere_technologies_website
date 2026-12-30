import 'server-only';
import { instantDayLabel } from '@/shared/lib/day-label';
import { todayIn, zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import {
  organizationScope,
  socialCustomerIdWhere,
  type ClientScope,
} from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import type { GrowthClient } from './growth-scope';
import { dayToDate, daysBetween, localDay, reportDue, roas, shiftDay } from './growth-metrics';
import { googleAdsService } from '../google-ads/google-ads.service';
import { savedOnlyFrom } from '../google-ads/google-ads-sync';
import { roasStartDay } from './roas-start';
import { shopifyService } from './shopify.service';
import { moneyParts, oneCurrency } from '../../lib/money-parts';

const MAX_RANGE_DAYS = 400;

export interface GrowthSettingsDto {
  targetRoas: number;
  /** Max CPL for website / lead-gen clients; null means the desk uses ₹200. */
  targetCpl: number | null;
  dailyBudget: number | null;
  budgetCap: number | null;
  blogsPerMonth: number;
  reportEveryDays: number;
  contentSheetUrl: string | null;
  brandContext: string | null;
  insightsEnabled: boolean;
  /** Show rule-based ad suggestions to the agency. Off by default. */
  adAdviceEnabled: boolean;
  lastInsightsAt: string | null;
}

const num = (v: { toNumber(): number } | null | undefined): number | null =>
  v == null ? null : v.toNumber();

export async function getSettings(
  organizationId: string,
  customerId: string
): Promise<GrowthSettingsDto> {
  const row = await prisma.socialGrowthSettings.findFirst({
    where: { organizationId, customerId },
  });
  return {
    targetRoas: num(row?.targetRoas) ?? 10,
    targetCpl: num(row?.targetCpl),
    dailyBudget: num(row?.dailyBudget),
    budgetCap: num(row?.budgetCap),
    blogsPerMonth: row?.blogsPerMonth ?? 5,
    reportEveryDays: row?.reportEveryDays ?? 15,
    contentSheetUrl: row?.contentSheetUrl ?? null,
    brandContext: row?.brandContext ?? null,
    insightsEnabled: row?.insightsEnabled ?? true,
    adAdviceEnabled: row?.adAdviceEnabled ?? false,
    lastInsightsAt: row?.lastInsightsAt?.toISOString() ?? null,
  };
}

export async function updateSettings(
  gc: GrowthClient,
  input: Partial<Omit<GrowthSettingsDto, 'lastInsightsAt'>>
): Promise<GrowthSettingsDto> {
  const current = await getSettings(gc.organizationId, gc.customerId);
  const next = { ...current, ...input };
  if (next.dailyBudget != null && next.budgetCap != null && next.dailyBudget > next.budgetCap) {
    throw new HttpError(400, 'The daily budget is above the budget cap.');
  }
  const data = {
    targetRoas: next.targetRoas.toFixed(2),
    targetCpl: next.targetCpl == null ? null : next.targetCpl.toFixed(2),
    dailyBudget: next.dailyBudget == null ? null : next.dailyBudget.toFixed(2),
    budgetCap: next.budgetCap == null ? null : next.budgetCap.toFixed(2),
    blogsPerMonth: next.blogsPerMonth,
    reportEveryDays: next.reportEveryDays,
    // Left out means unchanged: the goals form does not send it and must not unlink the sheet.
    contentSheetUrl: (input.contentSheetUrl === undefined ? current : next).contentSheetUrl || null,
    brandContext: next.brandContext || null,
    insightsEnabled: next.insightsEnabled,
    adAdviceEnabled: next.adAdviceEnabled,
  };
  await prisma.socialGrowthSettings.upsert({
    where: { customerId: gc.customerId },
    update: data,
    create: { organizationId: gc.organizationId, customerId: gc.customerId, ...data },
  });
  return getSettings(gc.organizationId, gc.customerId);
}

export interface DailyRow {
  date: string;
  orders: number | null;
  sales: number | null;
  sessions: number | null;
  atc: number | null;
  spend: number | null;
  metaPurchases: number | null;
  metaRevenue: number | null;
  metaLeads: number | null;
}

export interface CampaignRow {
  id: string;
  name: string;
  status: string;
  objective: string | null;
  spend: number;
  purchases: number;
  revenue: number;
  roas: number | null;
  costPerPurchase: number | null;
  ctr: number | null;
  atc: number;
  /** Currency of the campaign's ad account. */
  currency: string;
}

/** The client's own ad accounts, as on Home and All insights: never one of the agency. */
function customerAdAccounts(organizationId: string, customerId: string) {
  return prisma.adAccount.findMany({
    where: { organizationId, customerId, isAgencyAccount: false },
    select: { id: true, currency: true },
  });
}

/** The job reads every account at least once a day. Numbers older than this lack days. */
const GOOGLE_TOO_OLD_MS = 36 * 60 * 60_000;

const NO_GOOGLE_ADS = {
  hasGoogleAds: false,
  currency: null as string | null,
  spend: 0,
  conversions: 0,
  campaigns: [] as CampaignRow[],
  dailySpend: new Map<string, number>(),
  error: null as string | null,
};

/**
 * Why the saved Google numbers can't stand for these dates, or null. A part must not pass for the
 * whole: days before the saved ones, or a period that ended after the last read.
 */
function missingGoogleDays(
  { savedFrom, readAt, account }: Awaited<ReturnType<typeof googleAdsService.overview>>,
  from: string,
  to: string
): string | null {
  if (savedFrom) return savedOnlyFrom(savedFrom);
  if (!readAt) return null;
  // Google refuses an account that is closed or on hold, so its numbers never get newer.
  if (to >= todayIn(account.timeZone) && account.status !== 'ENABLED') return null;
  // A period that still runs is never complete, but the last days of it must not be missing.
  const enough =
    to >= todayIn(account.timeZone)
      ? Date.now() - GOOGLE_TOO_OLD_MS
      : +zonedDayRange(from, to, account.timeZone).lt;
  if (+new Date(readAt) >= enough) return null;
  return `Google Ads was last read on ${instantDayLabel(readAt, account.timeZone)}, before these dates ended.`;
}

/** Google Ads for Growth, from the saved numbers of the first linked account. Never throws. */
async function googleAdsForDesk(
  organizationId: string,
  customerId: string,
  from: string,
  to: string
): Promise<{
  hasGoogleAds: boolean;
  currency: string | null;
  spend: number;
  conversions: number;
  campaigns: CampaignRow[];
  dailySpend: Map<string, number>;
  error: string | null;
}> {
  const accounts = await prisma.socialGoogleAdsAccount.findMany({
    where: { organizationId, customerId },
    select: { googleCustomerId: true, name: true, currency: true },
    orderBy: { name: 'asc' },
  });
  if (!accounts.length) {
    return NO_GOOGLE_ADS;
  }

  try {
    const scope = organizationScope(organizationId, customerId);
    const read = (options?: { fresh: true }) =>
      googleAdsService.overview(
        scope,
        accounts[0]!.googleCustomerId,
        { mode: 'range', since: from, until: to },
        options
      );
    let overview = await read();
    let missing = missingGoogleDays(overview, from, to);
    if (missing && !overview.savedFrom) {
      // Only the end is missing, and nothing else may read it in time for an automatic report.
      overview = await read({ fresh: true });
      missing = missingGoogleDays(overview, from, to);
    }
    if (missing) throw new HttpError(409, missing);
    const dailySpend = new Map<string, number>();
    for (const point of overview.daily) {
      if (!point.date) continue;
      dailySpend.set(point.date, (dailySpend.get(point.date) ?? 0) + point.spend);
    }
    const campaigns: CampaignRow[] = overview.campaigns
      .filter((c) => c.spend > 0 || c.leads > 0)
      .map((c) => ({
        id: `google:${c.id}`,
        name: c.name,
        status: c.status,
        objective: c.objective,
        spend: c.spend,
        purchases: c.leads,
        revenue: 0,
        roas: null,
        costPerPurchase: c.costPerLead,
        // The overview has a percentage; the desk's tables take the share, like Meta's rows.
        ctr: c.ctr / 100,
        atc: 0,
        currency: accounts[0]!.currency,
      }));
    return {
      hasGoogleAds: true,
      currency: accounts[0]!.currency,
      spend: overview.totals.spend,
      conversions: overview.totals.leads,
      campaigns,
      dailySpend,
      error: null,
    };
  } catch (error) {
    return {
      hasGoogleAds: true,
      currency: accounts[0]!.currency,
      spend: 0,
      conversions: 0,
      campaigns: [],
      dailySpend: new Map(),
      error: error instanceof Error ? error.message : 'Could not load Google Ads',
    };
  }
}

export async function resolveRange(
  organizationId: string,
  customerId: string,
  preset: string | null,
  fromRaw: string | null,
  toRaw: string | null,
  timeZone: string
): Promise<{ from: string; to: string; label: string }> {
  const today = todayIn(timeZone);
  const isDay = (v: string | null): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
  if (preset === 'custom' && isDay(fromRaw) && isDay(toRaw)) {
    const from = fromRaw <= toRaw ? fromRaw : toRaw;
    const to = fromRaw <= toRaw ? toRaw : fromRaw;
    if (daysBetween(from, to).length > MAX_RANGE_DAYS)
      throw new HttpError(400, `Pick at most ${MAX_RANGE_DAYS} days.`);
    return { from, to, label: 'Custom' };
  }
  if (preset === '30d') return { from: shiftDay(today, -29), to: today, label: 'Last 30 days' };
  if (preset === 'month') return { from: `${today.slice(0, 8)}01`, to: today, label: 'This month' };
  if (preset === 'life') {
    const accountIds = (await customerAdAccounts(organizationId, customerId)).map((a) => a.id);
    const [firstStore, firstAd, firstVisit] = await Promise.all([
      prisma.shopifyDailyMetric.findFirst({
        where: { organizationId, customerId },
        orderBy: { date: 'asc' },
        select: { date: true },
      }),
      accountIds.length
        ? prisma.adInsightDaily.findFirst({
            where: { adAccountId: { in: accountIds }, level: 'campaign' },
            orderBy: { date: 'asc' },
            select: { date: true },
          })
        : null,
      prisma.ga4DailyMetric.findFirst({
        where: { organizationId, customerId },
        orderBy: { date: 'asc' },
        select: { date: true },
      }),
    ]);
    const candidates = [firstStore?.date, firstAd?.date, firstVisit?.date].filter(
      Boolean
    ) as Date[];
    const earliest = candidates.length
      ? candidates
          .reduce((a, b) => (a < b ? a : b))
          .toISOString()
          .slice(0, 10)
      : shiftDay(today, -89);
    const from =
      daysBetween(earliest, today).length > MAX_RANGE_DAYS
        ? shiftDay(today, -(MAX_RANGE_DAYS - 1))
        : earliest;
    return { from, to: today, label: 'Lifetime' };
  }
  return { from: shiftDay(today, -6), to: today, label: 'Last 7 days' };
}

export async function overview(
  gc: GrowthClient,
  params: { preset: string | null; from: string | null; to: string | null },
  { includeAds = true }: { includeAds?: boolean } = {}
) {
  const { organizationId, customerId } = gc;
  const [store, settings, clientRow] = await Promise.all([
    shopifyService.get(organizationId, customerId),
    getSettings(organizationId, customerId),
    prisma.socialCustomer.findUnique({ where: { id: customerId }, select: { clientType: true } }),
  ]);
  const timeZone = store.timeZone ?? 'Asia/Kolkata';
  // The dates come from the workspace's own day, like Home and All insights, not from the store's.
  const range = await resolveRange(
    organizationId,
    customerId,
    params.preset,
    params.from,
    params.to,
    await orgTimeZone(organizationId)
  );
  // Rows of a store that was linked before stay saved; they are not this store's sales.
  const storeId = store.connected
    ? (
        await prisma.socialShopifyStore.findFirst({
          where: { organizationId, customerId },
          select: { id: true },
        })
      )?.id
    : undefined;
  const fromDate = dayToDate(range.from);
  const toDate = dayToDate(range.to);
  const accounts = includeAds ? await customerAdAccounts(organizationId, customerId) : [];
  const accountIds = accounts.map((a) => a.id);

  const [storeRows, ga4Rows, adByDay, adByCampaign, google, roasStart] = await Promise.all([
    prisma.shopifyDailyMetric.findMany({
      where: {
        organizationId,
        customerId,
        ...(storeId ? { storeId } : {}),
        date: { gte: fromDate, lte: toDate },
      },
    }),
    prisma.ga4DailyMetric.findMany({
      where: { organizationId, customerId, date: { gte: fromDate, lte: toDate } },
      select: { date: true, sessions: true, addToCarts: true },
    }),
    accountIds.length
      ? prisma.adInsightDaily.groupBy({
          by: ['date'],
          where: {
            adAccountId: { in: accountIds },
            level: 'campaign',
            date: { gte: fromDate, lte: toDate },
          },
          _sum: { spend: true, purchases: true, purchaseValue: true, leads: true },
        })
      : Promise.resolve([]),
    accountIds.length
      ? prisma.adInsightDaily.groupBy({
          by: ['adAccountId', 'entityId'],
          where: {
            adAccountId: { in: accountIds },
            level: 'campaign',
            date: { gte: fromDate, lte: toDate },
          },
          _sum: {
            spend: true,
            purchases: true,
            purchaseValue: true,
            clicks: true,
            impressions: true,
            addToCart: true,
            leads: true,
          },
        })
      : Promise.resolve([]),
    includeAds
      ? googleAdsForDesk(organizationId, customerId, range.from, range.to)
      : Promise.resolve(NO_GOOGLE_ADS),
    roasStartDay(organizationId, customerId, accountIds),
  ]);

  const storeByDay = new Map(storeRows.map((r) => [r.date.toISOString().slice(0, 10), r]));
  const ga4ByDay = new Map(ga4Rows.map((r) => [r.date.toISOString().slice(0, 10), r]));
  const adDay = new Map(adByDay.map((r) => [r.date.toISOString().slice(0, 10), r._sum]));
  const hasStore = store.connected;
  const hasGa4 = ga4Rows.length > 0;
  const hasMetaAds = accountIds.length > 0;
  const hasGoogleAds = google.hasGoogleAds;
  const hasAds = hasMetaAds || hasGoogleAds;
  const metaCurrency = oneCurrency(accounts);
  // One currency for all ad money of the client, or null: rupees are never added to dollars.
  const adCurrency = oneCurrency([
    ...accounts,
    ...(google.currency ? [{ currency: google.currency }] : []),
  ]);

  const days: DailyRow[] = daysBetween(range.from, range.to).map((date) => {
    const s = storeByDay.get(date);
    const g = ga4ByDay.get(date);
    const a = adDay.get(date);
    const metaSpend = hasMetaAds ? (a?.spend?.toNumber() ?? 0) : 0;
    const googleSpend = hasGoogleAds ? (google.dailySpend.get(date) ?? 0) : 0;
    // Shopify sessions win when the store is linked; otherwise use GA4 so website clients show traffic.
    const sessions = s?.sessions ?? (hasGa4 ? (g?.sessions ?? 0) : null);
    const atc = s?.addToCart ?? (hasGa4 ? (g?.addToCarts ?? 0) : null);
    return {
      date,
      orders: hasStore ? (s?.orders ?? null) : null,
      sales: hasStore ? (s ? s.sales.toNumber() : null) : null,
      sessions,
      atc,
      spend: adCurrency ? metaSpend + googleSpend : null,
      metaPurchases: hasMetaAds ? (a?.purchases ?? 0) : null,
      metaRevenue: metaCurrency ? (a?.purchaseValue?.toNumber() ?? 0) : null,
      metaLeads: hasMetaAds ? (a?.leads ?? 0) : null,
    };
  });

  const sum = (key: keyof DailyRow, from = range.from): number | null => {
    let total = 0;
    let any = false;
    for (const d of days) {
      if (d.date < from) continue;
      const v = d[key];
      if (typeof v === 'number') {
        total += v;
        any = true;
      }
    }
    return any ? Math.round(total * 100) / 100 : null;
  };

  const entities = adByCampaign.length
    ? await prisma.adEntity.findMany({
        where: {
          adAccountId: { in: accountIds },
          level: 'campaign',
          externalId: { in: adByCampaign.map((r) => r.entityId) },
        },
        select: { externalId: true, name: true, status: true, objective: true },
      })
    : [];
  const entityById = new Map(entities.map((e) => [e.externalId, e]));
  const currencyById = new Map(accounts.map((a) => [a.id, a.currency]));
  const campaigns: CampaignRow[] = adByCampaign
    .map((r) => {
      const e = entityById.get(r.entityId);
      const spend = r._sum.spend?.toNumber() ?? 0;
      const purchases = r._sum.purchases ?? 0;
      const revenue = r._sum.purchaseValue?.toNumber() ?? 0;
      const impressions = Number(r._sum.impressions ?? 0);
      const clicks = r._sum.clicks ?? 0;
      return {
        id: r.entityId,
        name: e?.name ?? r.entityId,
        status: e?.status ?? 'UNKNOWN',
        objective: e?.objective ?? null,
        spend,
        purchases,
        revenue,
        roas: roas(revenue, spend),
        costPerPurchase: purchases ? Math.round((spend / purchases) * 100) / 100 : null,
        ctr: impressions ? clicks / impressions : null,
        atc: r._sum.addToCart ?? 0,
        currency: currencyById.get(r.adAccountId) ?? 'INR',
      };
    })
    .filter((c) => c.spend > 0 || c.purchases > 0)
    .sort((a, b) => b.spend - a.spend);

  const metaSpendTotal = metaCurrency
    ? days.reduce((n, d) => n + (adDay.get(d.date)?.spend?.toNumber() ?? 0), 0)
    : null;
  const googleSpendTotal = hasGoogleAds ? (google.error ? null : google.spend) : null;
  const totals = {
    sales: sum('sales'),
    orders: sum('orders'),
    sessions: sum('sessions'),
    atc: sum('atc'),
    spend: sum('spend'),
    metaSpend: metaSpendTotal == null ? null : Math.round(metaSpendTotal * 100) / 100,
    googleSpend: googleSpendTotal,
    metaPurchases: sum('metaPurchases'),
    metaRevenue: sum('metaRevenue'),
    metaLeads: sum('metaLeads'),
    googleConversions: hasGoogleAds && !google.error ? google.conversions : null,
  };
  // Sales in rupees against spend in dollars says nothing.
  const sameMoney = !store.currency || store.currency === adCurrency;
  // Not with Google Ads: its spend is in the total, and it may have started before Meta.
  const roasFrom = !hasGoogleAds && roasStart && roasStart > range.from ? roasStart : null;
  const shopifyRoas =
    hasStore && sameMoney
      ? roas(sum('sales', roasFrom ?? undefined), sum('spend', roasFrom ?? undefined))
      : null;
  const spendParts = moneyParts([
    ...campaigns.map((c) => ({ currency: c.currency, amount: c.spend })),
    ...(google.currency ? [{ currency: google.currency, amount: google.spend }] : []),
  ]);
  const metaRoas = roas(totals.metaRevenue, totals.metaSpend);

  return {
    client: { id: customerId, name: gc.customerName, clientType: clientRow?.clientType ?? null },
    range,
    store,
    settings: includeAds ? settings : { ...settings, dailyBudget: null, budgetCap: null },
    /** False: the user has no "View ads" right, so everything about ads is left out. */
    adsVisible: includeAds,
    adCurrency,
    metaCurrency,
    googleCurrency: google.currency,
    hasAds,
    hasMetaAds,
    hasGoogleAds,
    googleError: google.error,
    totals: {
      ...totals,
      /** All ad spend, one amount per currency; `spend` is null when there is more than one. */
      spendParts,
      /** Shopify sales ÷ spend when store linked; otherwise Meta purchase value ÷ Meta spend. */
      roas: shopifyRoas ?? metaRoas,
      shopifyRoas,
      /** Set when `shopifyRoas` starts later than the range: the first day with sales and ads. */
      roasFrom: shopifyRoas == null ? null : roasFrom,
      metaRoas,
      aov: totals.orders ? Math.round(((totals.sales ?? 0) / totals.orders) * 100) / 100 : null,
    },
    days,
    campaigns,
    googleCampaigns: google.campaigns,
    counts: await deskCounts(organizationId, customerId, settings.reportEveryDays, timeZone),
  };
}

export async function deskCounts(
  organizationId: string,
  customerId: string,
  reportEveryDays: number,
  timeZone: string
) {
  const [tasks, ads, blogs, lastReport] = await Promise.all([
    prisma.socialTask.groupBy({
      by: ['status'],
      where: { organizationId, customerId },
      _count: { _all: true },
    }),
    prisma.socialAdPlanItem.groupBy({
      by: ['status'],
      where: { organizationId, customerId },
      _count: { _all: true },
    }),
    prisma.socialBlog.groupBy({
      by: ['status'],
      where: { organizationId, customerId },
      _count: { _all: true },
    }),
    prisma.socialGrowthReport.findFirst({
      where: { organizationId, customerId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
  ]);
  const count = (rows: { status: string; _count: { _all: number } }[], status: string) =>
    rows.find((r) => r.status === status)?._count._all ?? 0;
  const today = localDay(new Date(), timeZone);
  const due = reportDue(
    lastReport ? localDay(lastReport.createdAt, timeZone) : null,
    today,
    reportEveryDays
  );
  return {
    openTasks: count(tasks, 'todo'),
    reviewTasks: count(tasks, 'review'),
    pendingAds: count(ads, 'pending'),
    approvedAds: count(ads, 'approved'),
    draftBlogs: count(blogs, 'draft'),
    approvedBlogs: count(blogs, 'approved'),
    reportDue: due.due,
    nextReportDue: due.nextDue,
  };
}

/** "All clients" view: one row per client with last-7-day numbers. */
export async function clientsSummary(scope: ClientScope, opts: { includeAds: boolean }) {
  const customers = await prisma.socialCustomer.findMany({
    where: {
      organizationId: scope.organizationId,
      deletedAt: null,
      ...socialCustomerIdWhere(scope),
    },
    select: { id: true, name: true, clientType: true },
    orderBy: { name: 'asc' },
  });
  if (!customers.length) return [];
  const ids = customers.map((c) => c.id);
  const today = todayIn(await orgTimeZone(scope.organizationId));
  const from = dayToDate(shiftDay(today, -6));
  const to = dayToDate(today);

  const [stores, sales, accounts, googleAccounts, tasks, settings] = await Promise.all([
    prisma.socialShopifyStore.findMany({
      where: { organizationId: scope.organizationId, customerId: { in: ids } },
      select: {
        customerId: true,
        status: true,
        lastError: true,
        lastSyncedAt: true,
        currency: true,
      },
    }),
    prisma.shopifyDailyMetric.groupBy({
      by: ['customerId'],
      where: {
        organizationId: scope.organizationId,
        customerId: { in: ids },
        date: { gte: from, lte: to },
      },
      _sum: { sales: true, orders: true },
    }),
    opts.includeAds
      ? prisma.adAccount.findMany({
          where: {
            organizationId: scope.organizationId,
            customerId: { in: ids },
            isAgencyAccount: false,
          },
          select: { id: true, customerId: true, currency: true },
        })
      : Promise.resolve([]),
    prisma.socialGoogleAdsAccount.findMany({
      where: { organizationId: scope.organizationId, customerId: { in: ids } },
      select: { customerId: true },
    }),
    prisma.socialTask.groupBy({
      by: ['customerId', 'status'],
      where: {
        organizationId: scope.organizationId,
        customerId: { in: ids },
        status: { in: ['todo', 'review'] },
      },
      _count: { _all: true },
    }),
    prisma.socialGrowthSettings.findMany({
      where: { organizationId: scope.organizationId, customerId: { in: ids } },
      select: { customerId: true, targetRoas: true },
    }),
  ]);
  const spendRows = accounts.length
    ? await prisma.adInsightDaily.groupBy({
        by: ['adAccountId'],
        where: {
          adAccountId: { in: accounts.map((a) => a.id) },
          level: 'campaign',
          date: { gte: from, lte: to },
        },
        _sum: { spend: true, purchaseValue: true },
      })
    : [];
  const adsVisible = opts.includeAds;
  return customers.map((c) => {
    const store = stores.find((s) => s.customerId === c.id);
    const s = sales.find((r) => r.customerId === c.id);
    const own = accounts.filter((a) => a.customerId === c.id);
    const rows = own.map(({ id, currency }) => {
      const sum = spendRows.find((r) => r.adAccountId === id)?._sum;
      return {
        currency,
        amount: sum?.spend?.toNumber() ?? 0,
        revenue: sum?.purchaseValue?.toNumber() ?? 0,
      };
    });
    const spend = moneyParts(rows);
    // ROAS only where spend and sales are in one currency.
    const sp =
      spend.length === 1
        ? { spend: spend[0].amount, metaRevenue: rows.reduce((n, r) => n + r.revenue, 0) }
        : undefined;
    const sameMoney = !store?.currency || store.currency === spend[0]?.currency;
    const salesTotal = s?._sum.sales?.toNumber() ?? null;
    return {
      id: c.id,
      name: c.name,
      storeConnected: Boolean(store),
      storeStatus: store?.status ?? null,
      storeCurrency: store?.currency ?? null,
      clientType: c.clientType ?? null,
      lastError: store?.lastError ?? null,
      lastSyncedAt: store?.lastSyncedAt?.toISOString() ?? null,
      adsVisible,
      hasAds:
        accounts.some((a) => a.customerId === c.id) ||
        googleAccounts.some((a) => a.customerId === c.id),
      sales7d: store ? (salesTotal ?? 0) : null,
      orders7d: store ? (s?._sum.orders ?? 0) : null,
      /** Meta spend, one amount per currency. */
      spend7d: spend.length ? spend : null,
      // Prefer Shopify ROAS; fall back to Meta-reported so non-store websites still show a number.
      roas7d:
        store && sp
          ? sameMoney
            ? roas(salesTotal ?? 0, sp.spend)
            : null
          : sp
            ? roas(sp.metaRevenue, sp.spend)
            : null,
      metaRoas7d: sp ? roas(sp.metaRevenue, sp.spend) : null,
      targetRoas: settings.find((x) => x.customerId === c.id)?.targetRoas.toNumber() ?? 10,
      openTasks: tasks.find((t) => t.customerId === c.id && t.status === 'todo')?._count._all ?? 0,
      reviewTasks:
        tasks.find((t) => t.customerId === c.id && t.status === 'review')?._count._all ?? 0,
    };
  });
}
