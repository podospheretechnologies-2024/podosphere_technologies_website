import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { DEFAULT_TARGET_CPL, dayToDate, localDay, shiftDay } from '../growth/growth-metrics';
import type { GrowthClient } from '../growth/growth-scope';
import { getSettings, type GrowthSettingsDto } from '../growth/growth.service';
import {
  adMoney,
  buildAdAdvice,
  RECENT_DAYS,
  shortDay,
  type AdAdvice,
  type AdAdviceWindow,
  type AdLearning,
} from './ad-advice';
import { adsCoverage } from './ads-coverage';

const DAY_MS = 86_400_000;
/** Numbers older than this get a "data is old" message instead of advice. */
const MAX_DATA_AGE_MS = 2 * DAY_MS;
/**
 * One structure sync rewrites every campaign and ad set still in Meta. A row this much older than
 * the newest row of its own level in the account was deleted there and keeps its last status
 * forever. Per level, so ad sets keep their learning state when only the ad set call fails.
 */
const GONE_FROM_META_MS = DAY_MS;
/** Turned off by a person. Statuses such as DISAPPROVED or WITH_ISSUES are not in here: those need a look. */
const OFF_STATUSES = new Set(['PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'ARCHIVED', 'DELETED']);

export interface AdAdviceAccount {
  id: string;
  name: string;
  currency: string;
  /** When Meta was last asked for all ad numbers of the account. */
  fetchedAt: string | null;
  /** Set instead of `advice` when the numbers are missing or old. */
  message: string | null;
  advice: AdAdvice | null;
}

export interface AdAdviceDto {
  /** False: the switch is off for this client, nothing else is filled in. */
  enabled: boolean;
  /** Said when the client has no target of their own. */
  targetNote: string | null;
  /** One entry per ad account: currency, time zone and data age belong to the account. */
  accounts: AdAdviceAccount[];
}

const OFF: AdAdviceDto = { enabled: false, targetNote: null, accounts: [] };

/** Ad suggestions for one client. Reads our own synced tables only; never calls Meta. */
export async function getAdAdvice(gc: GrowthClient, now = new Date()): Promise<AdAdviceDto> {
  const { organizationId, customerId } = gc;
  const settings = await getSettings(organizationId, customerId);
  if (!settings.adAdviceEnabled) return OFF;

  const accounts = await prisma.adAccount.findMany({
    where: { organizationId, customerId, isAgencyAccount: false, status: 1 },
    select: { id: true, name: true, currency: true, timezoneName: true },
    orderBy: { name: 'asc' },
  });
  if (!accounts.length) return { ...OFF, enabled: true };
  const accountIds = accounts.map((a) => a.id);

  const [entities, coverage, newestReads] = await Promise.all([
    prisma.adEntity.findMany({
      where: { adAccountId: { in: accountIds }, level: { in: ['campaign', 'adset', 'ad'] } },
      select: {
        adAccountId: true,
        level: true,
        externalId: true,
        parentId: true,
        name: true,
        status: true,
        objective: true,
        dailyBudget: true,
        learningStatus: true,
        learningSince: true,
        updatedAt: true,
      },
    }),
    adsCoverage(accounts),
    prisma.socialSavedAnswer.findMany({
      where: { provider: 'meta_ads', accountId: { in: accountIds }, kind: 'sync', key: 'numbers' },
      select: { accountId: true, payload: true },
    }),
  ]);

  const newest = new Map<string, number>();
  const levelKey = (accountId: string, level: string) => `${accountId}:${level}`;
  for (const e of entities) {
    const key = levelKey(e.adAccountId, e.level);
    newest.set(key, Math.max(newest.get(key) ?? 0, e.updatedAt.getTime()));
  }
  type Entity = (typeof entities)[number];
  const inMeta = (e: Entity) =>
    newest.get(levelKey(e.adAccountId, e.level))! - e.updatedAt.getTime() < GONE_FROM_META_MS;
  const active = entities.filter((e) => e.status === 'ACTIVE' && inMeta(e));

  const childrenOf = new Map<string, Entity[]>();
  for (const e of entities) {
    if (e.level === 'campaign') continue;
    const key = `${levelKey(e.adAccountId, e.level)}:${e.parentId}`;
    childrenOf.set(key, [...(childrenOf.get(key) ?? []), e]);
  }
  /** Meta calls a campaign ACTIVE even when everything inside it is paused. Unknown or old rows never count as off. */
  const allOff = (parent: Entity, level: 'adset' | 'ad'): boolean => {
    const children =
      childrenOf.get(`${levelKey(parent.adAccountId, level)}:${parent.externalId}`) ?? [];
    const synced = newest.get(levelKey(parent.adAccountId, level)) ?? 0;
    if (
      !children.length ||
      newest.get(levelKey(parent.adAccountId, 'campaign'))! - synced >= GONE_FROM_META_MS
    )
      return false;
    return children.every(
      (e) => !inMeta(e) || OFF_STATUSES.has(e.status) || (level === 'adset' && allOff(e, 'ad'))
    );
  };
  const campaigns = active.filter((e) => e.level === 'campaign' && !allOff(e, 'adset'));
  const campaignIds = campaigns.map((c) => c.externalId);
  const ofCampaigns = { adAccountId: { in: accountIds }, level: 'campaign', entityId: { in: campaignIds } };

  const [firstSpend, daily] = campaignIds.length
    ? await Promise.all([
        prisma.adInsightDaily.groupBy({
          by: ['entityId'],
          where: { ...ofCampaigns, spend: { gt: 0 } },
          _min: { date: true },
        }),
        prisma.adInsightDaily.findMany({
          // 14 days, plus up to 2 days of data age and a day for account time zones.
          where: { ...ofCampaigns, date: { gte: dayToDate(shiftDay(localDay(now, 'UTC'), -17)) } },
          select: {
            adAccountId: true,
            entityId: true,
            date: true,
            fetchedAt: true,
            spend: true,
            leads: true,
            purchases: true,
            purchaseValue: true,
            clicks: true,
            impressions: true,
            frequency: true,
          },
        }),
      ])
    : [[], []];
  const firstSpendBy = new Map(firstSpend.map((r) => [r.entityId, r._min.date]));

  const windowOf = (campaignId: string, from: string, to: string): AdAdviceWindow => {
    const out: AdAdviceWindow = { spend: 0, leads: 0, purchases: 0, purchaseValue: 0, clicks: 0, impressions: 0, frequency: null };
    let weighted = 0;
    let shown = 0;
    for (const row of daily) {
      const day = row.date.toISOString().slice(0, 10);
      if (row.entityId !== campaignId || day < from || day > to) continue;
      const impressions = Number(row.impressions);
      out.spend += row.spend.toNumber();
      out.leads += row.leads;
      out.purchases += row.purchases;
      out.purchaseValue += row.purchaseValue.toNumber();
      out.clicks += row.clicks;
      out.impressions += impressions;
      if (row.frequency != null) {
        weighted += row.frequency.toNumber() * impressions;
        shown += impressions;
      }
    }
    if (shown > 0) out.frequency = weighted / shown;
    return out;
  };

  /**
   * When the numbers of the last days were read. `coverage` waits for all 90 days, which Meta refuses
   * to some accounts, and these need only 14. The rows alone do not say it: a campaign that showed
   * nothing has no row of its last days.
   */
  const lastRead = (accountId: string): Date | null => {
    const saved = newestReads.find((row) => row.accountId === accountId)?.payload as {
      newestAt?: string | null;
    } | null | undefined;
    const times = [
      coverage.get(accountId)?.readAt,
      saved?.newestAt && new Date(saved.newestAt),
      ...daily.filter((row) => row.adAccountId === accountId).map((row) => row.fetchedAt),
    ].flatMap((at) => (at ? [+at] : []));
    return times.length ? new Date(Math.max(...times)) : null;
  };

  const result: AdAdviceAccount[] = [];
  for (const account of accounts) {
    const own = campaigns.filter((c) => c.adAccountId === account.id);
    if (!own.length) continue;
    const fetchedAt = lastRead(account.id);
    const base = { id: account.id, name: account.name, currency: account.currency, fetchedAt: fetchedAt?.toISOString() ?? null };
    // Numbers and campaign states come from two syncs; either one being old makes the advice old.
    const asOf = fetchedAt && new Date(Math.min(fetchedAt.getTime(), newest.get(levelKey(account.id, 'campaign'))!));
    if (!asOf || now.getTime() - asOf.getTime() > MAX_DATA_AGE_MS) {
      const message = asOf
        ? `Ads ka data ${shortDay(localDay(asOf, account.timezoneName))} ke baad update nahi hua, isliye abhi koi sujhav nahi. Ads page par ad account ka connection check karein.`
        : 'Is ad account ka data abhi tak nahi aaya, isliye abhi koi sujhav nahi.';
      result.push({ ...base, message, advice: null });
      continue;
    }
    // The day of the last fetch, not of the clock: that day is the partial one, later ones are missing.
    const today = localDay(fetchedAt!, account.timezoneName);
    const advice = buildAdAdvice({
      today,
      currency: account.currency,
      targetCpl: settings.targetCpl ?? defaultTargetCpl(account.currency),
      targetRoas: settings.targetRoas,
      campaigns: own.map((c) => {
        const adSets = active.filter((e) => e.level === 'adset' && e.adAccountId === account.id && e.parentId === c.externalId);
        return {
          id: c.externalId,
          name: c.name,
          objective: c.objective,
          dailyBudget: c.dailyBudget == null ? null : fromMinorUnits(c.dailyBudget.toNumber(), account.currency),
          firstSpendDate: firstSpendBy.get(c.externalId)?.toISOString().slice(0, 10) ?? null,
          last7: windowOf(c.externalId, shiftDay(today, -7), shiftDay(today, -1)),
          prev7: windowOf(c.externalId, shiftDay(today, -14), shiftDay(today, -8)),
          recentDays: Array.from({ length: RECENT_DAYS }, (_, n) => shiftDay(today, n - RECENT_DAYS)).map(
            (day) => windowOf(c.externalId, day, day)
          ),
          sameDaysBefore: windowOf(c.externalId, shiftDay(today, -7 - RECENT_DAYS), shiftDay(today, -8)),
          adSetEdits: adSets.map((e) => (e.learningSince ? localDay(e.learningSince, account.timezoneName) : null)),
          learning: adSets
            .map((e) => e.learningStatus)
            .filter((s): s is AdLearning => s === 'LEARNING' || s === 'SUCCESS' || s === 'FAIL'),
        };
      }),
    });
    result.push({ ...base, message: null, advice });
  }
  return { enabled: true, targetNote: targetNote(settings, result), accounts: result };
}

/** The desk default is in rupees; 200 dollars per lead would make every campaign look good. */
const defaultTargetCpl = (currency: string): number | null => (currency === 'INR' ? DEFAULT_TARGET_CPL : null);

function targetNote(settings: GrowthSettingsDto, accounts: AdAdviceAccount[]): string | null {
  const first = accounts.find((a) => a.advice?.items.some((i) => i.reasons.targetCost === DEFAULT_TARGET_CPL));
  if (settings.targetCpl != null || !first) return null;
  return `Is client ka apna target set nahi hai, isliye ${adMoney(DEFAULT_TARGET_CPL, first.currency)} per lead maana gaya hai. Setup mein badal lein.`;
}

/** Currencies Meta counts in whole units, so their budgets are not in hundredths. */
const WHOLE_UNIT_CURRENCIES = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND']);

function fromMinorUnits(amount: number, currency: string): number {
  return WHOLE_UNIT_CURRENCIES.has(currency) ? amount : amount / 100;
}

/** The same advice for the desk's AI calls, or null when off / nothing to say. */
export async function adAdviceContext(gc: GrowthClient) {
  const { accounts } = await getAdAdvice(gc);
  if (!accounts.length) return null;
  return {
    note: 'Rule-based suggestions already shown to the agency. Do not contradict a "wait" verdict: never propose changing, pausing or cutting those campaigns yet.',
    accounts: accounts.map(({ name, message, advice }) => ({
      ad_account: name,
      ...(advice
        ? {
            period: `${advice.period.from} to ${advice.period.to}`,
            summary: advice.topLine,
            campaigns: advice.items.map((i) => ({ name: i.name, verdict: i.verdict ?? 'no verdict', line: i.line })),
          }
        : { summary: message }),
    })),
  };
}
