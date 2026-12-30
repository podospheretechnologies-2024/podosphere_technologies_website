import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { AdsAdItem, AdsAdSetItem, AdsTotals } from '../../types/ads';
import type { GoogleAdsCampaignItem, GoogleAdsOverview } from '../../types/google-ads';
import { normalizeStatus, type GoogleAdsAccountRow } from './google-ads-client';
import { toDate, type GoogleEntityDetails, type GoogleNumbers } from './google-ads-sync';

/* The numbers of the Google tab, added up from the saved days. No call to Google is made here. */

const MICROS = 1_000_000;
/** The page shows this many of each, the ones with the most spend. */
const ROW_LIMIT = 500;

/** What a database sum gives: big whole numbers and decimals, or null without rows. */
type Amount = bigint | number | { toString(): string } | null | undefined;
interface Sum {
  costMicros?: Amount;
  impressions?: Amount;
  clicks?: Amount;
  conversions?: Amount;
}

/** Rates come from the sums, never from the rates of single days. */
export function numbersOf(sum: Sum | null | undefined) {
  const spend = Number(sum?.costMicros ?? 0) / MICROS;
  const impressions = Number(sum?.impressions ?? 0);
  const clicks = Number(sum?.clicks ?? 0);
  const conversions = Number(sum?.conversions ?? 0);
  return {
    spend,
    impressions,
    clicks,
    ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
    cpc: clicks > 0 ? spend / clicks : 0,
    leads: Math.round(conversions * 100) / 100,
    costPerLead: conversions > 0 ? spend / conversions : null,
  };
}

function formatBudget(amount: number, currency: string): string {
  const formatted = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount);
  return `${formatted} Daily`;
}

/** What Google does not give, in the shape that the Meta tables share. */
const NOT_ON_GOOGLE = {
  reach: null,
  frequency: null,
  cpm: null,
  startsAt: null,
  endsAt: null,
  attributionLabel: null,
  bidStrategyLabel: null,
  recommendations: 0,
};

const byActiveThenSpend = <T extends { status: string; spend: number }>(a: T, b: T) =>
  Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || b.spend - a.spend;

function arrange<T extends { status: string; spend: number }>(items: T[]): T[] {
  return items
    .sort((a, b) => b.spend - a.spend)
    .slice(0, ROW_LIMIT)
    .sort(byActiveThenSpend);
}

type Numbers = Pick<GoogleAdsOverview, 'totals' | 'daily' | 'campaigns' | 'adGroups' | 'ads'>;

/** `listedAt`: what is not in the newest list of Google is not listed; its spend stays in the totals. */
export async function savedOverview(
  row: Pick<GoogleAdsAccountRow, 'id' | 'currency'>,
  { since, until }: { since: string; until: string },
  { listedAt }: Pick<GoogleNumbers, 'listedAt'>
): Promise<Numbers> {
  const where = { accountId: row.id, date: { gte: toDate(since), lte: toDate(until) } };
  const _sum = { costMicros: true, impressions: true, clicks: true, conversions: true } as const;
  const listed = (['campaign', 'ad_group', 'ad'] as const).flatMap((level) => {
    const at = listedAt[level];
    return at ? [{ level, readAt: { gte: new Date(at) } }] : [];
  });
  const [totals, days, sums, entities] = await Promise.all([
    prisma.socialGoogleAdsDaily.aggregate({ where: { ...where, level: 'campaign' }, _sum }),
    prisma.socialGoogleAdsDaily.groupBy({
      by: ['date'],
      where: { ...where, level: 'campaign' },
      _sum: { costMicros: true, clicks: true },
      orderBy: { date: 'asc' },
    }),
    prisma.socialGoogleAdsDaily.groupBy({ by: ['level', 'entityId'], where, _sum }),
    prisma.socialGoogleAdsEntity.findMany({ where: { accountId: row.id, OR: listed } }),
  ]);
  const sumOf = new Map(sums.map((sum) => [`${sum.level}:${sum.entityId}`, sum._sum]));
  const items = (level: string) =>
    entities
      .filter((entity) => entity.level === level)
      .map((entity) => {
        const stats = numbersOf(sumOf.get(`${level}:${entity.externalId}`));
        return {
          entity,
          details: (entity.details ?? {}) as GoogleEntityDetails,
          item: {
            ...NOT_ON_GOOGLE,
            ...stats,
            linkClicks: stats.clicks || null,
            id: entity.externalId,
            name: entity.name,
            status: normalizeStatus(entity.status),
          },
        };
      });

  const campaigns: GoogleAdsCampaignItem[] = items('campaign').map(({ entity, item }) => {
    const budgetAmount = entity.budgetMicros === null ? null : Number(entity.budgetMicros) / MICROS;
    return {
      ...item,
      objective: entity.channelType ?? 'UNKNOWN',
      budgetAmount,
      budgetType: budgetAmount === null ? null : 'daily',
      budgetLabel: budgetAmount === null ? null : formatBudget(budgetAmount, row.currency),
      sharedBudget: entity.sharedBudget,
      landingPageViews: 0,
    };
  });
  const adGroups: AdsAdSetItem[] = items('ad_group').map(({ entity, item, details }) => ({
    ...item,
    campaignId: entity.campaignId,
    campaignName: details.campaignName ?? null,
    targeting: { ageMin: null, ageMax: null, locations: [], interests: [], behaviors: [] },
  }));
  const ads: AdsAdItem[] = items('ad').map(({ entity, item, details }) => ({
    ...item,
    id: entity.externalId.split('~').pop() ?? '',
    campaignId: entity.campaignId,
    campaignName: details.campaignName ?? null,
    adsetId: entity.parentId,
    adsetName: details.adGroupName ?? null,
    thumbnailUrl: null,
    primaryText: details.descriptions?.[0] || null,
    headline: details.headline ?? null,
    description: details.descriptions?.[1] || null,
  }));

  const all: AdsTotals = { ...numbersOf(totals._sum), reach: null };
  return {
    totals: all,
    daily: days.map((day) => {
      const { spend, clicks } = numbersOf(day._sum);
      return { date: day.date.toISOString().slice(0, 10), spend, clicks };
    }),
    campaigns: arrange(campaigns),
    adGroups: arrange(adGroups),
    ads: arrange(ads),
  };
}
