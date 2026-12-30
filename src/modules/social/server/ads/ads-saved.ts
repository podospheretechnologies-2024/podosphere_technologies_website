import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type {
  AdAccountItem,
  AdsAdItem,
  AdsAdSetItem,
  AdsAdSetTargeting,
  AdsCampaignItem,
  AdsDailyPoint,
  AdsExtraMetrics,
  AdsHistoryPoint,
  AdsLeadItem,
  AdsOverview,
  AdsReportLevel,
  AdsReportRow,
  AdsTotals,
} from '../../types/ads';
import {
  adItemToLiveAd,
  budgetOf,
  creativeFields,
  formatAttribution,
  formatBidStrategy,
  formatEnds,
  parseTargeting,
  type GraphAd,
  type GraphAdSet,
  type GraphCampaign,
} from './ads-graph-map';

/*
 * The Ads page from our own rows. Counts are added up over the days; what can't be added up (reach,
 * frequency, goal results, rankings) comes from the saved answer for exactly these days.
 */

/** `AdEntity.details`: display values, never Meta's raw answer. */
export interface AdEntityDetails {
  v: 1;
  /** In the smallest unit of the currency, like the `dailyBudget` column. */
  lifetimeBudget?: number;
  /** YYYY-MM-DD */
  startsAt?: string;
  endsAt?: string;
  bidStrategy?: string;
  attribution?: string;
  targeting?: AdsAdSetTargeting;
  /** Of an ad: `parentId` is its ad set. */
  campaignId?: string;
  creative?: {
    thumbnailUrl: string | null;
    primaryText: string | null;
    headline: string | null;
    description: string | null;
  };
}

const MAX_TARGETING_NAMES = 50;
const MAX_URL = 2048;
/** By whole characters: half an emoji is no valid text, and MySQL refuses the row. */
export const cutText = (text: string, length: number) =>
  Array.from(text.toWellFormed()).slice(0, length).join('');
const cut = (text: string | null, length: number) =>
  typeof text === 'string' ? cutText(text, length) : null;

/** An odd shape in one ad must not stop the sync of the whole account. */
function orUndefined<T>(parse: () => T): T | undefined {
  try {
    return parse();
  } catch {
    return undefined;
  }
}

function targetingDetails(raw: GraphAdSet['targeting']): AdsAdSetTargeting | undefined {
  const targeting = orUndefined(() => parseTargeting(raw));
  return (
    targeting && {
      ...targeting,
      locations: targeting.locations.slice(0, MAX_TARGETING_NAMES),
      interests: targeting.interests.slice(0, MAX_TARGETING_NAMES),
      behaviors: targeting.behaviors.slice(0, MAX_TARGETING_NAMES),
    }
  );
}

function creativeDetails(raw: GraphAd['creative']): AdEntityDetails['creative'] {
  const creative = orUndefined(() => creativeFields(raw));
  return (
    creative && {
      thumbnailUrl: (creative.thumbnailUrl?.length ?? 0) > MAX_URL ? null : creative.thumbnailUrl,
      primaryText: cut(creative.primaryText, 2000),
      headline: cut(creative.headline, 255),
      description: cut(creative.description, 500),
    }
  );
}

export const campaignDetails = (node: Partial<GraphCampaign>): AdEntityDetails => ({
  v: 1,
  lifetimeBudget: Number(node.lifetime_budget) || undefined,
  startsAt: formatEnds(node.start_time) ?? undefined,
  endsAt: formatEnds(node.stop_time) ?? undefined,
  bidStrategy: formatBidStrategy(node.bid_strategy) ?? undefined,
});

export const adSetDetails = (node: Partial<GraphAdSet>): AdEntityDetails => ({
  v: 1,
  lifetimeBudget: Number(node.lifetime_budget) || undefined,
  startsAt: formatEnds(node.start_time) ?? undefined,
  endsAt: formatEnds(node.end_time) ?? undefined,
  bidStrategy: formatBidStrategy(node.bid_strategy) ?? undefined,
  attribution: orUndefined(() => formatAttribution(node.attribution_spec)) ?? undefined,
  targeting: targetingDetails(node.targeting),
});

export const adDetails = (node: Partial<GraphAd>): AdEntityDetails => ({
  v: 1,
  campaignId: node.campaign_id,
  creative: creativeDetails(node.creative),
});

/** Of one campaign, ad set, ad or the account, for exactly the days of the answer. */
export interface PeriodRow {
  reach: number | null;
  frequency: number | null;
  goalResults: number | null;
  goalLabel: string | null;
  costPerGoalResult: number | null;
  videoAverageSeconds: number | null;
  qualityRanking?: string | null;
  engagementRanking?: string | null;
  conversionRanking?: string | null;
}

export interface MetaPeriodAnswer {
  since: string;
  until: string;
  /** Null: nothing was shown in these days. */
  account: PeriodRow | null;
  campaign: Record<string, PeriodRow>;
  adset: Record<string, PeriodRow>;
  ad: Record<string, PeriodRow>;
}

export interface SavedEntity {
  level: AdsReportLevel;
  externalId: string;
  parentId: string | null;
  name: string;
  status: string;
  objective: string | null;
  /** In the smallest unit of the currency. */
  dailyBudget: number | null;
  details: AdEntityDetails | null;
  /** Meta still had it at the last read of the whole list. */
  listed: boolean;
}

/** The counts that were added to the daily rows later. */
export const LATER_COUNTS = [
  'linkClicks',
  'outboundClicks',
  'landingPageViews',
  'conversations',
  'thruPlays',
  'video25',
  'video50',
  'video75',
  'video100',
] as const;

/** Daily rows of one thing, added up. */
export interface SavedSums {
  spend: number;
  impressions: number;
  clicks: number;
  leads: number;
  purchases: number;
  purchaseValue: number;
  /** Null when one of the days was not read again since these counts exist. */
  later: Record<(typeof LATER_COUNTS)[number], number> | null;
}

const NO_SUMS: SavedSums = {
  spend: 0,
  impressions: 0,
  clicks: 0,
  leads: 0,
  purchases: 0,
  purchaseValue: 0,
  later: null,
};

type SumColumn = Exclude<keyof SavedSums, 'later'> | (typeof LATER_COUNTS)[number];

export function toSums(group: {
  _sum: Partial<Record<SumColumn, unknown>>;
  _count: { _all: number; linkClicks: number };
}): SavedSums {
  const sum = (column: SumColumn) => Number(group._sum[column] ?? 0);
  return {
    spend: sum('spend'),
    impressions: sum('impressions'),
    clicks: sum('clicks'),
    leads: sum('leads'),
    purchases: sum('purchases'),
    purchaseValue: sum('purchaseValue'),
    // They are always written together, so one of them speaks for all.
    later:
      group._count.linkClicks < group._count._all
        ? null
        : (Object.fromEntries(LATER_COUNTS.map((column) => [column, sum(column)])) as NonNullable<
            SavedSums['later']
          >),
  };
}

export function addSums(all: SavedSums[]): SavedSums {
  const total = { ...NO_SUMS };
  for (const sums of all) {
    total.spend += sums.spend;
    total.impressions += sums.impressions;
    total.clicks += sums.clicks;
    total.leads += sums.leads;
    total.purchases += sums.purchases;
    total.purchaseValue += sums.purchaseValue;
  }
  total.spend = Math.round(total.spend * 100) / 100;
  return total;
}

const ratio = (top: number, bottom: number, times = 1) => (bottom ? (top / bottom) * times : 0);
/** Meta leaves a count of 0 out of its answer, and the page shows a dash for it. */
const orNull = (value: number | undefined) => value || null;

function statsOf(sums: SavedSums) {
  const { spend, impressions, clicks, leads } = sums;
  return {
    spend,
    impressions,
    clicks,
    ctr: ratio(clicks, impressions, 100),
    cpc: ratio(spend, clicks),
    leads,
    costPerLead: leads ? spend / leads : null,
  };
}

export function totalsFromSaved(
  sums: SavedSums | undefined,
  /** Undefined: not known for these days. Null: nothing was shown. */
  period: PeriodRow | null | undefined
): AdsTotals {
  return {
    ...statsOf(sums ?? NO_SUMS),
    reach: period === undefined ? null : period ? period.reach : 0,
  };
}

function extraFromSaved(sums: SavedSums, period: PeriodRow | undefined): AdsExtraMetrics {
  const { spend, purchases, purchaseValue, later } = sums;
  return {
    costPerLinkClick: later?.linkClicks ? spend / later.linkClicks : null,
    outboundClicks: orNull(later?.outboundClicks),
    goalResults: period?.goalResults ?? null,
    goalLabel: period?.goalLabel ?? null,
    costPerGoalResult: period?.costPerGoalResult ?? null,
    purchases,
    purchaseValue: purchases || purchaseValue ? purchaseValue : null,
    roas: purchaseValue && spend ? purchaseValue / spend : null,
    conversationsStarted: later?.conversations ?? null,
    landingPageViews: later?.landingPageViews ?? null,
    thruPlays: orNull(later?.thruPlays),
    video25: orNull(later?.video25),
    video50: orNull(later?.video50),
    video75: orNull(later?.video75),
    video100: orNull(later?.video100),
    videoAverageSeconds: period?.videoAverageSeconds ?? null,
    qualityRanking: period?.qualityRanking ?? null,
    engagementRanking: period?.engagementRanking ?? null,
    conversionRanking: period?.conversionRanking ?? null,
  };
}

/** The columns of a campaign, ad set or ad that Meta only sends when it was shown. */
function deliveryOf(sums: SavedSums | undefined, period: PeriodRow | undefined) {
  if (!sums) return { reach: null, frequency: null, cpm: null, linkClicks: null };
  return {
    reach: period?.reach ?? null,
    frequency: period?.frequency ?? null,
    cpm: sums.impressions ? (sums.spend / sums.impressions) * 1000 : null,
    linkClicks: sums.later?.linkClicks ?? null,
  };
}

const activeFirst = (
  a: { status: string; spend: number },
  b: { status: string; spend: number }
): number => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || b.spend - a.spend;

export interface SavedOverviewInput {
  account: AdAccountItem;
  /** Newest first, as Meta lists them; also the ones that Meta does not list any more. */
  entities: SavedEntity[];
  /** By level and Meta id. Something without a row had no numbers in these days. */
  sums: Record<AdsReportLevel, Map<string, SavedSums>>;
  total: SavedSums;
  daily: AdsDailyPoint[];
  /** Null when Meta's own answer for these days is not there. */
  period: MetaPeriodAnswer | null;
  leads: AdsLeadItem[];
  /** Meta's open recommendations by id. */
  recommendations: Record<string, number>;
}

/** Pure: everything on the page that is made of numbers. */
export function overviewFromSaved(
  input: SavedOverviewInput
): Pick<AdsOverview, 'totals' | 'daily' | 'campaigns' | 'adSets' | 'ads' | 'leads' | 'liveAds'> {
  const { account, entities, sums, period, recommendations } = input;
  const byId = new Map(entities.map((entity) => [entity.externalId, entity]));
  const nameOf = (id: string | null) => (id ? (byId.get(id)?.name ?? null) : null);
  const listed = (level: AdsReportLevel) =>
    entities.filter((entity) => entity.level === level && entity.listed);
  const budget = ({ dailyBudget, details }: SavedEntity) =>
    budgetOf(
      {
        daily_budget: String(dailyBudget ?? ''),
        lifetime_budget: String(details?.lifetimeBudget ?? ''),
      },
      account.currency
    );
  const numbers = ({ level, externalId }: SavedEntity) => {
    const own = sums[level].get(externalId);
    const answer = period?.[level][externalId];
    return {
      own,
      stats: statsOf(own ?? NO_SUMS),
      delivery: deliveryOf(own, answer),
      extra: own ? extraFromSaved(own, answer) : null,
    };
  };

  const adSetEntities = listed('adset');
  const attributionOf = new Map<string, string | null>();
  for (const { parentId, details } of adSetEntities) {
    if (parentId && !attributionOf.has(parentId)) {
      attributionOf.set(parentId, details?.attribution ?? null);
    }
  }

  const campaigns = listed('campaign').map((entity): AdsCampaignItem => {
    const { own, stats, delivery, extra } = numbers(entity);
    return {
      id: entity.externalId,
      name: entity.name,
      status: entity.status,
      objective: entity.objective ?? '',
      ...budget(entity),
      ...stats,
      landingPageViews: own?.later?.landingPageViews ?? 0,
      ...delivery,
      startsAt: entity.details?.startsAt ?? null,
      endsAt: entity.details?.endsAt ?? null,
      attributionLabel: attributionOf.get(entity.externalId) ?? null,
      bidStrategyLabel: entity.details?.bidStrategy ?? null,
      recommendations: recommendations[entity.externalId] ?? 0,
      extra,
    };
  });

  const adSets = adSetEntities.map((entity): AdsAdSetItem => {
    const { own, stats, delivery, extra } = numbers(entity);
    return {
      id: entity.externalId,
      name: entity.name,
      status: entity.status,
      campaignId: entity.parentId,
      campaignName: nameOf(entity.parentId),
      ...budget(entity),
      targeting: entity.details?.targeting ?? parseTargeting(undefined),
      spend: stats.spend,
      impressions: own ? stats.impressions : null,
      clicks: own ? stats.clicks : null,
      ...delivery,
      ctr: own ? stats.ctr : null,
      cpc: own ? stats.cpc : null,
      leads: stats.leads,
      costPerLead: stats.costPerLead,
      startsAt: entity.details?.startsAt ?? null,
      endsAt: entity.details?.endsAt ?? null,
      attributionLabel: entity.details?.attribution ?? null,
      bidStrategyLabel: entity.details?.bidStrategy ?? null,
      recommendations: recommendations[entity.externalId] ?? 0,
      extra,
    };
  });

  const ads = listed('ad').map((entity): AdsAdItem => {
    const { stats, delivery, extra } = numbers(entity);
    const parent = entity.parentId ? byId.get(entity.parentId) : undefined;
    const adSet = parent?.level === 'adset' ? parent : undefined;
    const campaignId = entity.details?.campaignId ?? adSet?.parentId ?? null;
    const creative = entity.details?.creative;
    return {
      id: entity.externalId,
      name: entity.name,
      status: entity.status,
      campaignId,
      campaignName: nameOf(campaignId),
      adsetId: entity.parentId,
      adsetName: adSet?.name ?? null,
      thumbnailUrl: creative?.thumbnailUrl ?? null,
      primaryText: creative?.primaryText ?? null,
      headline: creative?.headline ?? null,
      description: creative?.description ?? null,
      ...stats,
      ...delivery,
      startsAt: adSet?.details?.startsAt ?? null,
      endsAt: adSet?.details?.endsAt ?? null,
      attributionLabel: adSet?.details?.attribution ?? null,
      bidStrategyLabel: adSet?.details?.bidStrategy ?? null,
      recommendations: recommendations[entity.externalId] ?? 0,
      extra,
    };
  });

  campaigns.sort(activeFirst);
  adSets.sort(activeFirst);
  ads.sort(activeFirst);
  return {
    totals: totalsFromSaved(input.total, period ? period.account : undefined),
    daily: input.daily,
    campaigns,
    adSets,
    ads,
    leads: input.leads,
    liveAds: ads
      .filter((ad) => ad.status === 'ACTIVE')
      .map(adItemToLiveAd)
      .sort((a, b) => b.spend - a.spend),
  };
}

/** Pure: the report without a breakdown. */
export function reportFromSaved(input: {
  level: AdsReportLevel;
  current: Map<string, SavedSums>;
  /** Null without a comparison. */
  previous: Map<string, SavedSums> | null;
  names: Map<string, string>;
  period: MetaPeriodAnswer | null;
}): AdsReportRow[] {
  const rows = [...input.current].map(([entityId, sums]): AdsReportRow => {
    const answer = input.period?.[input.level][entityId];
    const before = input.previous?.get(entityId);
    const { spend, impressions, clicks, leads, ctr, cpc } = statsOf(sums);
    return {
      entityId,
      entityName: input.names.get(entityId) ?? '(unnamed)',
      breakdownLabel: 'All',
      age: null,
      gender: null,
      country: null,
      publisherPlatform: null,
      platformPosition: null,
      device: null,
      region: null,
      hour: null,
      spend,
      impressions,
      reach: answer?.reach ?? null,
      clicks,
      leads,
      ctr,
      cpc,
      extra: extraFromSaved(sums, answer),
      previous: before
        ? {
            spend: before.spend,
            impressions: before.impressions,
            clicks: before.clicks,
            leads: before.leads,
          }
        : null,
    };
  });
  return rows.sort((a, b) => b.spend - a.spend);
}

export function historyPoint(date: string, sums: SavedSums): AdsHistoryPoint {
  const { spend, impressions, clicks, ctr, cpc, leads } = statsOf(sums);
  return { date, spend, impressions, clicks, ctr, cpc, leads };
}

interface LeadPayload {
  ad_id?: unknown;
  /** What Meta's webhook calls the ad. */
  adgroup_id?: unknown;
  created_time?: unknown;
  form_id?: unknown;
  ad_name?: unknown;
  adset_id?: unknown;
  adset_name?: unknown;
  campaign_id?: unknown;
  campaign_name?: unknown;
  answers?: unknown;
}

export interface SavedLead {
  externalId: string;
  createdAt: Date;
  formId: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  payload: unknown;
}

const textOf = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) || null : null;

/** The saved lead as the page shows it; null when it is not from one of these ads. */
export function leadFromSaved(
  lead: SavedLead,
  ads: Map<string, SavedEntity>,
  byId: Map<string, SavedEntity>
): AdsLeadItem | null {
  const payload = (lead.payload ?? {}) as LeadPayload;
  const adId = textOf(payload.ad_id) ?? textOf(payload.adgroup_id);
  const ad = adId ? ads.get(adId) : undefined;
  if (!ad) return null;
  const adset = ad.parentId ? byId.get(ad.parentId) : undefined;
  const campaignId =
    textOf(payload.campaign_id) ?? ad.details?.campaignId ?? adset?.parentId ?? null;
  const answers =
    payload.answers && typeof payload.answers === 'object'
      ? Object.entries(payload.answers)
      : // Meta did not let us read the answers: what we know of the person.
        Object.entries({ full_name: lead.name, email: lead.email, phone_number: lead.phone });
  return {
    id: lead.externalId,
    createdTime: lead.createdAt.toISOString(),
    adId,
    adName: textOf(payload.ad_name) ?? ad.name,
    adsetId: textOf(payload.adset_id) ?? ad.parentId,
    adsetName: textOf(payload.adset_name) ?? adset?.name ?? null,
    campaignId,
    campaignName:
      textOf(payload.campaign_name) ?? (campaignId ? byId.get(campaignId)?.name : null) ?? null,
    formId: lead.formId ?? textOf(payload.form_id),
    fields: answers.flatMap(([name, value]) => {
      const text = textOf(value);
      return text ? [{ name, values: [text] }] : [];
    }),
  };
}

/** Names in this table are 191 characters at most; Meta allows more. */
export const MAX_NAME = 191;

/** After a change Meta's lists can still hold the old value for a while. */
export const CHANGE_HOLDS_MS = 60_000;

/**
 * A change made from here is done in Meta: the saved row says so at once. Only a list that is read
 * a minute later may change it again (`saveEntity` goes by `readAt`).
 */
export async function entityChanged(
  adAccountId: string,
  externalId: string,
  change: { status?: string; name?: string; /** Smallest unit. */ dailyBudget?: number }
): Promise<void> {
  try {
    await prisma.adEntity.updateMany({
      where: { adAccountId, externalId },
      data: {
        ...change,
        ...(change.name ? { name: cutText(change.name, MAX_NAME) } : {}),
        readAt: new Date(Date.now() + CHANGE_HOLDS_MS),
      },
    });
  } catch (error) {
    // Meta has the change; the next read of the account brings it here.
    console.error('[ads] could not save a change', error);
  }
}
