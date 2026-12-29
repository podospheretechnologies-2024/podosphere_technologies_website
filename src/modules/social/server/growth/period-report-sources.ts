import 'server-only';
import { zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import type { ClientInsights } from '../../types/insights';
import { adsCoverage, allSince, isRunningAccount } from '../ads/ads-coverage';
import { dayToDate } from './growth-metrics';
import type { GrowthClient } from './growth-scope';

/**
 * Which connected sources can be trusted for a report: read after its last day was over, and saved
 * far enough back for the period it is compared with. Each source has days of its own time zone.
 */

export type SourceName = 'Shopify' | 'Meta ads' | 'Google Analytics';

export interface SourceReading {
  name: SourceName;
  /** When it was last read without an error; null = never. */
  readAt: Date | null;
  /** The end of the report's last day where this source counts its days. */
  endedAt: Date;
  /** Set when it needs a person, like a new login. */
  error: string | null;
}

/** Every reading has to be newer than the period: one old ad account makes the ads incomplete. */
export function lateSources(readings: SourceReading[]): {
  late: SourceName[];
  broken: { name: SourceName; reason: string }[];
} {
  const old = readings.filter(({ readAt, endedAt }) => !readAt || readAt < endedAt);
  const broken = new Map(
    old.flatMap(({ name, error }) => (error ? [[name, error] as const] : [])).reverse()
  );
  const late = new Set(old.map(({ name }) => name).filter((name) => !broken.has(name)));
  return { late: [...late], broken: [...broken].map(([name, reason]) => ({ name, reason })) };
}

const iso = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;

export interface ReportSources {
  late: SourceName[];
  broken: { name: SourceName; reason: string }[];
  /** False when Shopify does not give store visits; Google's count is not shown under its name. */
  storeVisits: boolean;
  /** False with several Google Ads accounts: only the first one is read. */
  allGoogleAds: boolean;
  /** True while Google Analytics can still add visits to the last day. */
  visitsStillCounting: boolean;
  /** True when this source is complete from day `from` on. */
  covers: (name: SourceName, from: string) => boolean;
}

export async function readSources(
  gc: GrowthClient,
  { from, to }: { from: string; to: string },
  timeZone: string,
  insights: Pick<ClientInsights, 'shopify' | 'website' | 'googleAds'>
): Promise<ReportSources> {
  const { organizationId, customerId } = gc;
  const own = { organizationId, customerId };
  const [store, property, accounts] = await Promise.all([
    prisma.socialShopifyStore.findFirst({
      where: own,
      select: { id: true, timeZone: true, lastSyncedAt: true, trafficAvailable: true },
    }),
    prisma.socialGa4Property.findFirst({
      where: own,
      select: { timeZone: true, lastSyncedAt: true },
    }),
    prisma.adAccount.findMany({
      where: { ...own, isAgencyAccount: false },
      select: { id: true, name: true, status: true, timezoneName: true, refreshNeeded: true },
    }),
  ]);
  const hasStore = Boolean(store) && insights.shopify.state !== 'not_connected';
  const ids = accounts.map((account) => account.id);
  const [firstStoreDay, firstVisitDay, adsRead, spending] = await Promise.all([
    hasStore && store
      ? prisma.shopifyDailyMetric.aggregate({ where: { storeId: store.id }, _min: { date: true } })
      : null,
    prisma.ga4DailyMetric.aggregate({ where: own, _min: { date: true } }),
    adsCoverage(accounts),
    prisma.adInsightDaily.groupBy({
      by: ['adAccountId'],
      where: {
        adAccountId: { in: ids },
        level: 'campaign',
        spend: { gt: 0 },
        date: { gte: dayToDate(from), lte: dayToDate(to) },
      },
    }),
  ]);

  const endOf = (zone: string | null) => zonedDayRange(from, to, zone || timeZone).lt;
  const readings: SourceReading[] = [];
  const firstDays: Record<SourceName, string | null> = {
    Shopify: iso(firstStoreDay?._min.date),
    'Meta ads': null,
    'Google Analytics': iso(firstVisitDay._min.date),
  };
  if (hasStore && store) {
    readings.push({
      name: 'Shopify',
      readAt: store.lastSyncedAt,
      endedAt: endOf(store.timeZone),
      error:
        insights.shopify.state === 'error'
          ? (insights.shopify.reason ?? 'The store needs to be connected again.')
          : null,
    });
  } else if (property) {
    readings.push({
      name: 'Google Analytics',
      readAt: property.lastSyncedAt,
      endedAt: endOf(property.timeZone),
      error:
        insights.website.state === 'error'
          ? (insights.website.reason ?? 'Google Analytics needs to be connected again.')
          : null,
    });
  }

  const spent = new Set(spending.map((row) => row.adAccountId));
  // Meta closed these and they spent nothing, so they are not read any more and nothing is missing.
  const inUse = accounts.filter((account) => isRunningAccount(account) || spent.has(account.id));
  for (const account of inUse) {
    readings.push({
      name: 'Meta ads',
      readAt: adsRead.get(account.id)?.readAt ?? null,
      endedAt: endOf(account.timezoneName),
      error: account.refreshNeeded
        ? `The Meta login expired for ${account.name}. Reconnect it.`
        : null,
    });
  }
  if (accounts.length > 0) {
    firstDays['Meta ads'] = allSince(inUse.flatMap((account) => adsRead.get(account.id) ?? []));
  }

  const { late, broken } = lateSources(readings);
  const missing = new Set<SourceName>([...late, ...broken.map(({ name }) => name)]);
  return {
    late,
    broken,
    storeVisits: hasStore && store?.trafficAvailable === true,
    allGoogleAds: insights.googleAds.accounts <= 1,
    visitsStillCounting:
      !hasStore &&
      Boolean(property) &&
      Date.now() - endOf(property?.timeZone ?? null).getTime() < 48 * 3600000,
    covers: (name, day) => {
      const first = firstDays[name];
      return !missing.has(name) && first !== null && day >= first;
    },
  };
}
