import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { DEFAULT_TARGET_CPL, dayToDate, localDay, shiftDay } from '../growth/growth-metrics';
import type { GrowthClient } from '../growth/growth-scope';
import { getSettings, type GrowthSettingsDto } from '../growth/growth.service';
import {
  adMoney,
  buildAdAdvice,
  shortDay,
  type AdAdvice,
  type AdAdviceWindow,
  type AdLearning,
} from './ad-advice';

const DAY_MS = 86_400_000;
/** Numbers older than this get a "data is old" message instead of advice. */
const MAX_DATA_AGE_MS = 2 * DAY_MS;
/**
 * One structure sync rewrites every campaign and ad set still in Meta. A row this much older than
 * the newest campaign of its account was deleted there and keeps its last status forever.
 */
const GONE_FROM_META_MS = DAY_MS;

export interface AdAdviceAccount {
  id: string;
  name: string;
  currency: string;
  /** When the ad numbers last came from Meta. */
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

  const [entities, freshness] = await Promise.all([
    prisma.adEntity.findMany({
      where: { adAccountId: { in: accountIds }, level: { in: ['campaign', 'adset'] } },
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
        updatedAt: true,
      },
    }),
    prisma.adInsightDaily.groupBy({
      by: ['adAccountId'],
      where: { adAccountId: { in: accountIds }, level: 'campaign' },
      _max: { fetchedAt: true },
    }),
  ]);

  const newestCampaign = new Map<string, number>();
  for (const e of entities) {
    if (e.level !== 'campaign') continue;
    newestCampaign.set(e.adAccountId, Math.max(newestCampaign.get(e.adAccountId) ?? 0, e.updatedAt.getTime()));
  }
  const active = entities.filter(
    (e) => e.status === 'ACTIVE' && (newestCampaign.get(e.adAccountId) ?? 0) - e.updatedAt.getTime() < GONE_FROM_META_MS
  );
  const campaigns = active.filter((e) => e.level === 'campaign');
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
          // One day extra: "today" differs between account time zones.
          where: { ...ofCampaigns, date: { gte: dayToDate(shiftDay(localDay(now, 'UTC'), -15)) } },
          select: {
            entityId: true,
            date: true,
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
  const fetchedBy = new Map(freshness.map((r) => [r.adAccountId, r._max.fetchedAt]));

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

  const result: AdAdviceAccount[] = [];
  for (const account of accounts) {
    const own = campaigns.filter((c) => c.adAccountId === account.id);
    if (!own.length) continue;
    const fetchedAt = fetchedBy.get(account.id) ?? null;
    const base = { id: account.id, name: account.name, currency: account.currency, fetchedAt: fetchedAt?.toISOString() ?? null };
    if (!fetchedAt || now.getTime() - fetchedAt.getTime() > MAX_DATA_AGE_MS) {
      const message = fetchedAt
        ? `Ads ka data ${shortDay(localDay(fetchedAt, account.timezoneName))} ke baad update nahi hua, isliye abhi koi sujhav nahi. Ads page par ad account ka connection check karein.`
        : 'Is ad account ka data abhi tak nahi aaya, isliye abhi koi sujhav nahi.';
      result.push({ ...base, message, advice: null });
      continue;
    }
    const today = localDay(now, account.timezoneName);
    const advice = buildAdAdvice({
      today,
      currency: account.currency,
      targetCpl: settings.targetCpl ?? DEFAULT_TARGET_CPL,
      targetRoas: settings.targetRoas,
      campaigns: own.map((c) => ({
        id: c.externalId,
        name: c.name,
        objective: c.objective,
        dailyBudget: c.dailyBudget == null ? null : fromMinorUnits(c.dailyBudget.toNumber(), account.currency),
        firstSpendDate: firstSpendBy.get(c.externalId)?.toISOString().slice(0, 10) ?? null,
        last7: windowOf(c.externalId, shiftDay(today, -7), shiftDay(today, -1)),
        prev7: windowOf(c.externalId, shiftDay(today, -14), shiftDay(today, -8)),
        learning: active
          .filter((e) => e.level === 'adset' && e.adAccountId === account.id && e.parentId === c.externalId)
          .map((e) => e.learningStatus)
          .filter((s): s is AdLearning => s === 'LEARNING' || s === 'SUCCESS' || s === 'FAIL'),
      })),
    });
    result.push({ ...base, message: null, advice });
  }
  return { enabled: true, targetNote: targetNote(settings, result), accounts: result };
}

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
