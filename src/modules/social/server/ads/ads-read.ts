import 'server-only';
import type { AdAccount } from '@/generated/prisma/client';
import { zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { isRestrictedAnywhere, ownedWhere } from '@/shared/server/own-scope';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { previousAdsRange } from '../../config/ads';
import {
  ADS_REPORT_BREAKDOWNS,
  type AdAccountItem,
  type AdsAudienceItem,
  type AdsAudiencesResult,
  type AdsCatalogItem,
  type AdsCatalogsResult,
  type AdsEntityHistory,
  type AdsEntityKind,
  type AdsLeadItem,
  type AdsOverview,
  type AdsReportBreakdown,
  type AdsReportLevel,
  type AdsReportResult,
  type AdsReportRow,
  type SavedInfo,
} from '../../types/ads';
import { shiftDay } from '../growth/growth-metrics';
import {
  failedLately,
  readSaved,
  REFRESH_COOLDOWN_MS,
  refreshSaved,
  savedInfo,
  savedOrLoad,
  STALE_AFTER_MS,
  WaitUntilError,
  type SavedAnswer,
  type SavedRef,
  type SkipReason,
} from '../saved-answers/saved-answer';
import { adsCoverage, oldRowsSince } from './ads-coverage';
import { extraInsightFields, toExtraMetrics } from './ads-extra-metrics';
import { adsGraphGet, getPaged, insightDateParams, mapPool, withExtraFields } from './ads-graph';
import {
  breakdownLabel,
  hourLabel,
  recommendationCounts,
  toTotals,
  type GraphBusiness,
  type GraphCatalog,
  type GraphCustomAudience,
  type GraphInsight,
  type GraphProductSet,
  type GraphRecommendation,
} from './ads-graph-map';
import { adsRange } from './ads-range';
import {
  addSums,
  historyPoint,
  LATER_COUNTS,
  leadFromSaved,
  overviewFromSaved,
  reportFromSaved,
  toSums,
  totalsFromSaved,
  type AdEntityDetails,
  type MetaPeriodAnswer,
  type SavedEntity,
  type SavedSums,
} from './ads-saved';
import {
  accountDay,
  accountToken,
  afterResponse,
  askMeta,
  backFailedLately,
  metaRef,
  numbersRef,
  oldestDay,
  readPeriod,
  refreshAccount,
  SETTLED_DAYS,
  structureRef,
  syncAccountStructure,
  type DateRange,
  type NumbersSync,
  type StructureSync,
} from './ads-sync';
import { ECOMMERCE_BACKFILL_DAYS } from './ads-sync-kinds';
import { queueRangeRead } from './ads.queue';
import type { AdsOverviewDateQuery } from './ads.schema';

/*
 * What the Ads page shows, from our database. Meta is asked only for something that was never read,
 * or by Refresh. Everything starts at the ad account inside the client scope.
 */

type Later = (run: () => Promise<void>) => void;
export interface AdsReadOptions {
  /** Refresh was pressed. */
  fresh?: boolean;
  /** Tests: instead of `after()` of Next. */
  later?: Later;
}

const LEADS_LIMIT = 5000;
const CATALOGS_AT_ONCE = 4;
/** A failed read is not tried again on every open. */
const RETRY_AFTER_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
/** The worker reads every account at least once a day; older means that it does not. */
const NOT_READ_MS = 26 * 60 * 60_000;
/** Reach and results by goal of today or yesterday are read again after this time, when opened. */
const PERIOD_STALE_MS = 2 * 60 * 60_000;
/** A page looks again this long for older days; then the worker or its queue must be down. */
const WAIT_FOR_OLDER_MS = 10 * 60_000;
const ASK_AGAIN_MS = 60 * 60_000;

/** The account inside the scope; throws 404 otherwise (no cross-client leak). */
export async function scopedAccount(scope: ClientScope, accountId: string): Promise<AdAccount> {
  const account = await prisma.adAccount.findFirst({
    where: { externalId: accountId, ...scopeWhere(scope) },
  });
  if (!account) throw new HttpError(404, 'Ad account not found in this workspace');
  return account;
}

export function toAccountItem(account: AdAccount): AdAccountItem {
  return {
    id: account.externalId,
    name: account.name,
    currency: account.currency,
    status: account.status,
    amountSpent: 0,
    hasToken: Boolean(account.accessTokenEncrypted),
    refreshNeeded: account.refreshNeeded,
  };
}

/** The account's own login. Refuses when there is none: the server's login is never used here. */
export function requireToken(account: AdAccount): string {
  const token = accountToken(account);
  if (token) return token;
  throw new HttpError(
    503,
    account.accessTokenEncrypted
      ? 'This ad account has to be connected again. Ask a workspace admin to press Reconnect on the Meta Ads page.'
      : 'This ad account is not connected. Ask a workspace admin to press Reconnect on the Meta Ads page.'
  );
}

const rangeKey = (date: AdsOverviewDateQuery) =>
  date.mode === 'preset' ? date.datePreset : `${date.since}_${date.until}`;

const isOlder = (at: Date | null, ms: number) => !at || Date.now() - +at > ms;

/** "2026-12-01" -> "1 Dec 2026". */
const dayText = (day: string) =>
  new Date(day).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** "3 Dec 2026, 8:00 am". */
const timeText = (at: Date, timeZone: string) =>
  at.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone });

const isFor = (payload: DateRange, range: DateRange) =>
  payload.since === range.since && payload.until === range.until;

/** Today or yesterday is in it, so its numbers still move. */
const isRecent = (account: AdAccount, range: DateRange) =>
  range.until >= shiftDay(accountDay(account), -1);

/** The part of these days that Meta still gives numbers for; null when that is none of them. */
function keptRange(account: AdAccount, { since, until }: DateRange): DateRange | null {
  const oldest = oldestDay(account);
  if (until < oldest) return null;
  return { since: since > oldest ? since : oldest, until };
}

const tooOldText = (account: AdAccount, range: DateRange) =>
  range.since < oldestDay(account)
    ? `Meta gives numbers for 37 months only: there are none before ${dayText(oldestDay(account))}.`
    : null;

const lines = (...parts: (string | null | false | undefined)[]) =>
  parts.filter(Boolean).join(' ') || null;

// ─── Daily numbers ───────────────────────────────────────────────────────────

/**
 * Since when this server waits for older days, per ad account. In memory on purpose: with the queue
 * down nothing else would tell, and after a restart a page only waits a little longer.
 */
const olderAsked = new Map<string, { since: string; at: number }>();

/** True while it is worth looking again: just asked for, or the worker was busy with it lately. */
function waitsForOlder(accountId: string, since: string, attemptAt: Date | null): boolean {
  const now = Date.now();
  const asked = olderAsked.get(accountId);
  if (!asked || since < asked.since || now - asked.at > ASK_AGAIN_MS || now < asked.at) {
    olderAsked.set(accountId, { since, at: now });
    return true;
  }
  return now - Math.max(asked.at, attemptAt?.getTime() ?? 0) < WAIT_FOR_OLDER_MS;
}

interface Numbers {
  answer: SavedAnswer<NumbersSync>;
  skipped: SkipReason | null;
  readAt: Date | null;
  /** The level whose rows add up to the account. */
  totalLevel: 'account' | 'campaign';
  /** The days of the page that Meta has numbers for; null when they are all too old. */
  kept: DateRange | null;
  /** The days of the page that are saved. */
  since: string;
  until: string;
  /** Set when the first days of the page are not saved. */
  savedFrom: string | null;
  /** None of the days is saved. */
  notSaved: boolean;
  /** They are being read again, or older days are. */
  refreshing: boolean;
}

/**
 * The state of the daily rows for these days. Meta is asked here only when nothing of the account
 * was ever read, or for Refresh; missing older days are left to the worker.
 */
async function numbersFor(
  account: AdAccount,
  date: AdsOverviewDateQuery,
  range: DateRange,
  { fresh = false, later = afterResponse }: AdsReadOptions
): Promise<Numbers> {
  let answer = await readSaved<NumbersSync>(numbersRef(account), { opened: true });
  // What a version before "sync/numbers" read counts as well, but not half of a first read of this one.
  const coverage = (await adsCoverage([account])).get(account.id);
  const oldRows = answer.payload ? null : await oldRowsSince(account.id, answer.firstTryAt);
  const first = answer.payload === null && !coverage?.readAt && !oldRows;
  const kept = keptRange(account, range);
  const period = kept && { key: rangeKey(date), range: kept };
  let skipped: SkipReason | null = null;
  let refreshing = false;
  if (first || fresh) {
    const token = requireToken(account);
    if (first && failedLately(answer)) throw new HttpError(502, answer.error);
    const result = await refreshAccount(
      account,
      token,
      period,
      first ? { firstOnly: true } : { minGapMs: REFRESH_COOLDOWN_MS }
    );
    if (first && result.answer.payload === null) {
      if (result.error && !(result.error instanceof WaitUntilError)) throw result.error;
      const { blockedUntil } = result.answer;
      const wait = blockedUntil ? Math.max(1, Math.ceil((+blockedUntil - Date.now()) / 60_000)) : 1;
      throw new HttpError(
        429,
        blockedUntil
          ? `The limit of Meta is reached. Look again in ${wait} minute${wait === 1 ? '' : 's'}.`
          : 'Meta is being asked for the first numbers right now. Look again in a minute.'
      );
    }
    answer = result.answer;
    skipped = fresh ? result.skipped : null;
  }
  const readAt = answer.payload?.newestAt
    ? new Date(answer.payload.newestAt)
    : (answer.readAt ?? coverage?.readAt ?? null);
  // The worker is down, or Meta closed the account so that the worker leaves it out.
  const token = accountToken(account);
  if (
    token &&
    !answer.busy &&
    !answer.blockedUntil &&
    isOlder(readAt, NOT_READ_MS) &&
    isOlder(answer.attemptAt, RETRY_AFTER_MS)
  ) {
    refreshing = true;
    later(async () => {
      await refreshAccount(account, token, period, { minGapMs: RETRY_AFTER_MS });
    });
  }

  const from = answer.payload?.from ?? null;
  // Not when days are missing between its last read and the first one of this version.
  const joined = from === null || !coverage?.readAt || accountDay(account, coverage.readAt) >= from;
  const oldFrom = (joined ? coverage?.since : null) ?? oldRows;
  // Rows that an older version read reach further back, but have no rows of the account itself.
  const accountRows = from !== null && (range.since >= from || oldFrom === null || oldFrom >= from);
  const start = accountRows ? from : (oldFrom ?? range.since);
  const savedFrom = start > range.since ? start : null;

  // After the first look, the worker reads the rest of the 90 days that reports need.
  const firstDay = new Date(Date.now() - (ECOMMERCE_BACKFILL_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const [wanted] = [kept?.since ?? [], first ? firstDay : []].flat().sort();
  const readingBack =
    from !== null &&
    wanted !== undefined &&
    wanted < from &&
    !answer.error &&
    !answer.blockedUntil &&
    !backFailedLately(answer.payload!) &&
    token !== null;
  if (readingBack) later(() => queueRangeRead(account.id, wanted));

  return {
    answer,
    skipped,
    readAt,
    totalLevel: accountRows ? 'account' : 'campaign',
    kept,
    since: savedFrom ?? range.since,
    until: range.until,
    savedFrom,
    notSaved: savedFrom !== null && savedFrom > range.until,
    refreshing:
      refreshing ||
      answer.busy ||
      (readingBack &&
        kept !== null &&
        savedFrom !== null &&
        waitsForOlder(account.id, wanted, answer.attemptAt)),
  };
}

/** The age of the numbers, and what is missing in them. */
function numbersInfo(
  numbers: Numbers,
  range: DateRange,
  account: AdAccount,
  extra: { refreshing?: boolean; notice?: string | null; laterMissing?: boolean } = {}
): SavedInfo {
  const { savedFrom, kept } = numbers;
  const missing =
    savedFrom && kept && savedFrom > kept.since
      ? `The numbers before ${dayText(savedFrom)} are not read from Meta yet.`
      : null;
  return savedInfo({ ...numbers.answer, readAt: numbers.readAt }, 'Meta', {
    skipped: numbers.skipped,
    refreshing: numbers.refreshing || Boolean(extra.refreshing),
    extra: lines(
      tooOldText(account, range),
      missing,
      extra.laterMissing &&
        'Link clicks, landing page views and video numbers of these days are not read yet, so they show a dash.',
      extra.notice
    ),
  });
}

const SUMMED = {
  spend: true,
  impressions: true,
  clicks: true,
  leads: true,
  purchases: true,
  purchaseValue: true,
  ...(Object.fromEntries(LATER_COUNTS.map((column) => [column, true])) as Record<
    (typeof LATER_COUNTS)[number],
    true
  >),
} as const;

const daysWhere = ({ since, until }: DateRange) => ({
  gte: new Date(since),
  lte: new Date(until),
});

/** Counts of these days by Meta id, for each of these levels. */
async function sumsBy(
  adAccountId: string,
  levels: string[],
  range: DateRange
): Promise<{ of: (level: string) => Map<string, SavedSums> }> {
  const groups = await prisma.adInsightDaily.groupBy({
    by: ['level', 'entityId'],
    where: { adAccountId, level: { in: levels }, date: daysWhere(range) },
    _sum: SUMMED,
    _count: { _all: true, linkClicks: true },
  });
  const rows = groups.map((group) => ({ ...group, sums: toSums(group) }));
  return {
    of: (level) =>
      new Map(rows.filter((row) => row.level === level).map((row) => [row.entityId, row.sums])),
  };
}

/**
 * Something on the page has days without link clicks. What Meta does not list any more does not
 * count: its days may never be read again.
 */
const isLaterMissing = (
  sums: { of: (level: string) => Map<string, SavedSums> },
  entities: SavedEntity[]
) =>
  entities.some(
    ({ listed, level, externalId }) => listed && sums.of(level).get(externalId)?.later === null
  );

// ─── Period answer, reports, lists ───────────────────────────────────────────

/** A saved answer for fixed dates. "Last 7 days" moves on every night: then it is read again. */
async function savedForDates<T extends DateRange>(
  ref: SavedRef,
  range: DateRange,
  load: () => Promise<T>,
  { fresh, later = afterResponse }: AdsReadOptions,
  staleMs = STALE_AFTER_MS
): Promise<{ payload: T; readAt: Date | null; info: SavedInfo }> {
  const { payload, readAt } = await readSaved<T>(ref);
  const moved = payload !== null && !isFor(payload, range);
  const settled = readAt && Date.parse(range.until) < +readAt - SETTLED_DAYS * DAY_MS;
  const { answer, info } = await savedOrLoad<T>(ref, load, {
    source: 'Meta',
    maxAgeMs: moved ? 0 : settled ? null : staleMs,
    fresh,
    later,
  });
  return { payload: answer.payload, readAt: answer.readAt, info };
}

interface Period {
  period: MetaPeriodAnswer | null;
  refreshing: boolean;
  notice: string | null;
}

/**
 * What the page may show of a saved period. Of other dates (last night's "7 days") only while the
 * right ones are being read. Said when it is older than the daily numbers next to it.
 */
async function shownPeriod(
  account: AdAccount,
  numbers: Numbers,
  saved: { payload: MetaPeriodAnswer | null; readAt: Date | null; refreshing: boolean }
): Promise<Period> {
  const { payload, readAt, refreshing } = saved;
  const range = numbers.kept;
  if (!range) return { period: null, refreshing: false, notice: null };
  if (!payload || (!isFor(payload, range) && !refreshing)) {
    return {
      period: null,
      refreshing,
      notice: 'The reach of these dates is not known, so it shows a dash.',
    };
  }
  const old =
    isRecent(account, range) &&
    readAt !== null &&
    numbers.readAt !== null &&
    +numbers.readAt - +readAt > PERIOD_STALE_MS;
  return {
    period: payload,
    refreshing,
    notice: old
      ? `Reach, frequency and results by goal are from ${timeText(readAt, await orgTimeZone(account.organizationId))}.`
      : null,
  };
}

/** Reach and the like. The page works without it, so a failure is only a line on it. */
async function periodFor(
  account: AdAccount,
  date: AdsOverviewDateQuery,
  numbers: Numbers,
  options: AdsReadOptions
): Promise<Period> {
  const ref = metaRef(account, 'period', rangeKey(date));
  const saved = await readSaved<MetaPeriodAnswer>(ref);
  const show = (period: Parameters<typeof shownPeriod>[2]) => shownPeriod(account, numbers, period);
  const range = numbers.kept;
  const token = accountToken(account);
  const failedNow =
    saved.error && saved.attemptAt && Date.now() - +saved.attemptAt < RETRY_AFTER_MS;
  if (!range || !token || (!saved.payload && (failedNow || saved.busy || saved.blockedUntil))) {
    return show({ ...saved, refreshing: saved.busy });
  }
  try {
    const { payload, readAt, info } = await savedForDates(
      ref,
      range,
      () => askMeta(account, () => readPeriod(account, token, range)),
      { later: options.later },
      isRecent(account, range) ? PERIOD_STALE_MS : STALE_AFTER_MS
    );
    return await show({ payload, readAt, refreshing: info.refreshing });
  } catch (error) {
    if (!(error instanceof HttpError)) console.error('[ads] period', error);
    return show({ payload: null, readAt: null, refreshing: false });
  }
}

/** Meta's open recommendations per campaign, ad set and ad. Never waited for. */
async function recommendationsFor(
  account: AdAccount,
  { later = afterResponse }: AdsReadOptions
): Promise<{ counts: Record<string, number>; refreshing: boolean }> {
  const ref = metaRef(account, 'recommendations');
  const saved = await readSaved<{ counts: Record<string, number> }>(ref, { opened: true });
  const token = accountToken(account);
  const due =
    token !== null &&
    !saved.busy &&
    !saved.blockedUntil &&
    isOlder(saved.readAt, STALE_AFTER_MS) &&
    isOlder(saved.attemptAt, RETRY_AFTER_MS);
  if (due) {
    later(async () => {
      await refreshSaved(
        ref,
        () =>
          askMeta(account, async () => ({
            counts: Object.fromEntries(
              recommendationCounts(
                await getPaged<GraphRecommendation>(
                  token,
                  `${account.externalId}/recommendations`,
                  { fields: 'object_ids,recommendation_type' }
                )
              )
            ),
          })),
        { minGapMs: RETRY_AFTER_MS, opened: true }
      );
    });
  }
  return { counts: saved.payload?.counts ?? {}, refreshing: due || saved.busy };
}

/** Everything we know of the account; `listed` is what Meta had at the last read of its lists. */
async function entitiesOf(account: AdAccount): Promise<SavedEntity[]> {
  const load = () =>
    Promise.all([
      readSaved<StructureSync>(structureRef(account)),
      prisma.adEntity.findMany({ where: { adAccountId: account.id } }),
    ]);
  let [structure, rows] = await load();
  const token = accountToken(account);
  // A new account: the hourly job had its numbers before the other job had its campaigns.
  if (
    !structure.payload &&
    rows.length === 0 &&
    token &&
    isOlder(structure.attemptAt, RETRY_AFTER_MS)
  ) {
    await syncAccountStructure(account, token);
    [structure, rows] = await load();
  }
  const listedAt = structure.payload?.listedAt ?? {};
  const newest = new Map<string, number>();
  for (const { level, updatedAt } of rows) {
    newest.set(level, Math.max(newest.get(level) ?? 0, +updatedAt));
  }
  return (
    rows
      .map((row): SavedEntity => {
        const level = row.level as AdsReportLevel;
        const since = listedAt[level];
        return {
          level,
          externalId: row.externalId,
          parentId: row.parentId,
          name: row.name,
          status: row.status,
          objective: row.objective,
          dailyBudget: row.dailyBudget === null ? null : Number(row.dailyBudget),
          details: row.details as unknown as AdEntityDetails | null,
          listed: since
            ? row.readAt !== null && +row.readAt >= Date.parse(since)
            : // Not read since the lists are kept: one read touched all that was there.
              newest.get(row.level)! - +row.updatedAt < DAY_MS,
        };
      })
      // Meta lists the newest first, and its ids only grow.
      .sort(
        (a, b) =>
          b.externalId.length - a.externalId.length || (b.externalId > a.externalId ? 1 : -1)
      )
  );
}

/** The people who filled in a lead form of these ads, from the leads that the webhook saved. */
async function leadsFor(
  scope: ClientScope,
  entities: SavedEntity[],
  range: DateRange
): Promise<AdsLeadItem[]> {
  const byId = new Map(entities.map((entity) => [entity.externalId, entity]));
  const ads = new Map([...byId].filter(([, entity]) => entity.level === 'ad'));
  if (ads.size === 0) return [];
  const zone = await orgTimeZone(scope.organizationId);
  const leads = await prisma.socialLead.findMany({
    where: ownedWhere(scope, 'lead', {
      source: 'facebook',
      createdAt: zonedDayRange(range.since, range.until, zone),
    }),
    select: {
      externalId: true,
      createdAt: true,
      formId: true,
      name: true,
      email: true,
      phone: true,
      payload: true,
    },
    orderBy: { createdAt: 'desc' },
    take: LEADS_LIMIT,
  });
  return leads.flatMap((lead) => leadFromSaved(lead, ads, byId) ?? []);
}

/** Leads come in through the client's Facebook Page, not through the ad account. */
async function noPageNotice(account: AdAccount): Promise<string | null> {
  const page = await prisma.socialIntegration.findFirst({
    where: {
      organizationId: account.organizationId,
      customerId: account.customerId,
      providerIdentifier: 'facebook',
      deletedAt: null,
      disabled: false,
      inBetweenSteps: false,
    },
    select: { id: true },
  });
  return page
    ? null
    : 'The people behind the leads are missing: connect the Facebook Page of this client.';
}

async function overview(
  scope: ClientScope,
  accountId: string,
  date: AdsOverviewDateQuery,
  options: AdsReadOptions = {}
): Promise<AdsOverview> {
  const account = await scopedAccount(scope, accountId);
  const range = await adsRange(scope.organizationId, date);
  const numbers = await numbersFor(account, date, range, options);
  const [entities, sums, days, period, recommendations] = await Promise.all([
    entitiesOf(account),
    sumsBy(account.id, [...new Set([numbers.totalLevel, 'campaign', 'adset', 'ad'])], numbers),
    prisma.adInsightDaily.groupBy({
      by: ['date'],
      where: { adAccountId: account.id, level: numbers.totalLevel, date: daysWhere(numbers) },
      _sum: { spend: true, clicks: true },
      orderBy: { date: 'asc' },
    }),
    periodFor(account, date, numbers, options),
    recommendationsFor(account, options),
  ]);
  const leads = await leadsFor(scope, entities, range);
  const total = addSums([...sums.of(numbers.totalLevel).values()]);
  const page = overviewFromSaved({
    account: toAccountItem(account),
    entities,
    sums: { campaign: sums.of('campaign'), adset: sums.of('adset'), ad: sums.of('ad') },
    total,
    daily: days.map((day) => ({
      date: day.date.toISOString().slice(0, 10),
      spend: Number(day._sum.spend ?? 0),
      clicks: day._sum.clicks ?? 0,
    })),
    period: period.period,
    leads,
    recommendations: recommendations.counts,
  });
  return {
    account: toAccountItem(account),
    datePreset: date.mode === 'preset' ? date.datePreset : null,
    ...range,
    savedFrom: numbers.savedFrom,
    notSaved: numbers.notSaved,
    ...page,
    ...numbersInfo(numbers, range, account, {
      refreshing: period.refreshing || recommendations.refreshing,
      laterMissing: isLaterMissing(sums, entities),
      notice: lines(
        period.notice,
        total.leads > 0 &&
          leads.length === 0 &&
          !isRestrictedAnywhere(scope) &&
          (await noPageNotice(account))
      ),
    }),
  };
}

/** Daily history and totals of one campaign, ad set or ad. */
async function entityHistory(
  scope: ClientScope,
  accountId: string,
  kind: Exclude<AdsEntityKind, 'lead'>,
  entityId: string,
  date: AdsOverviewDateQuery,
  options: AdsReadOptions = {}
): Promise<AdsEntityHistory> {
  const account = await scopedAccount(scope, accountId);
  const range = await adsRange(scope.organizationId, date);
  const numbers = await numbersFor(account, date, range, options);
  const where = { adAccountId: account.id, level: kind };
  const [entity, days, period] = await Promise.all([
    prisma.adEntity.findFirst({ where: { ...where, externalId: entityId }, select: { id: true } }),
    prisma.adInsightDaily.groupBy({
      by: ['date'],
      where: { ...where, entityId, date: daysWhere(numbers) },
      _sum: SUMMED,
      _count: { _all: true, linkClicks: true },
      orderBy: { date: 'asc' },
    }),
    readSaved<MetaPeriodAnswer>(metaRef(account, 'period', rangeKey(date))),
  ]);
  if (!entity && days.length === 0) throw new HttpError(404, 'Not found in this ad account');
  const byDay = days.map((day) => ({
    date: day.date.toISOString().slice(0, 10),
    sums: toSums(day),
  }));
  // The page behind this panel reads the period again when that is due.
  const answer = await shownPeriod(account, numbers, { ...period, refreshing: period.busy });
  return {
    kind,
    id: entityId,
    notSaved: numbers.notSaved,
    totals: totalsFromSaved(
      addSums(byDay.map(({ sums }) => sums)),
      answer.period ? (answer.period[kind][entityId] ?? null) : undefined
    ),
    history: byDay.map((day) => historyPoint(day.date, day.sums)),
    ...numbersInfo(numbers, range, account, {
      refreshing: answer.refreshing,
      notice: answer.notice,
    }),
  };
}

// ─── Reports ─────────────────────────────────────────────────────────────────

const idOf = (row: GraphInsight, level: AdsReportLevel) => row[`${level}_id`] ?? '';

function reportRowKey(row: GraphInsight, level: AdsReportLevel): string {
  return [
    idOf(row, level),
    row.age ?? '',
    row.gender ?? '',
    row.country ?? '',
    row.publisher_platform ?? '',
    row.platform_position ?? '',
    row.impression_device ?? '',
    row.region ?? '',
    row.device_platform ?? '',
    row.hourly_stats_aggregated_by_advertiser_time_zone ?? '',
  ].join('|');
}

/** Pure: Meta's rows of a report, next to the ones of the days before. */
export function reportRows(
  current: GraphInsight[],
  previous: GraphInsight[],
  level: AdsReportLevel,
  breakdown: AdsReportBreakdown
): AdsReportRow[] {
  const previousByKey = new Map(previous.map((row) => [reportRowKey(row, level), toTotals(row)]));
  return current
    .map((row): AdsReportRow => {
      const stats = toTotals(row);
      const before = previousByKey.get(reportRowKey(row, level));
      return {
        entityId: idOf(row, level),
        entityName: row[`${level}_name`] ?? '(unnamed)',
        breakdownLabel: breakdown === 'none' ? 'All' : breakdownLabel(row),
        age: row.age ?? null,
        gender: row.gender ?? null,
        country: row.country ?? null,
        publisherPlatform: row.publisher_platform ?? null,
        platformPosition: row.platform_position ?? null,
        device: row.impression_device ?? row.device_platform ?? null,
        region: row.region ?? null,
        hour: hourLabel(row),
        spend: stats.spend,
        impressions: stats.impressions,
        // Meta counts no reach per hour.
        reach: breakdown === 'hour' ? null : stats.reach,
        clicks: stats.clicks,
        leads: stats.leads,
        ctr: stats.ctr,
        cpc: stats.cpc,
        extra: toExtraMetrics(row),
        previous: before
          ? {
              spend: before.spend,
              impressions: before.impressions,
              clicks: before.clicks,
              leads: before.leads,
            }
          : null,
      };
    })
    .sort((a, b) => b.spend - a.spend);
}

type ReportBase = Omit<AdsReportResult, 'rows' | keyof SavedInfo>;

/** One call, or two with a comparison. A failed part fails the report: half of it is not saved. */
async function readBreakdown(
  account: AdAccount,
  base: ReportBase
): Promise<Omit<AdsReportResult, keyof SavedInfo>> {
  const token = requireToken(account);
  const { level, breakdown, since, until, compareSince, compareUntil } = base;
  // Meta sends no reach and no video numbers per hour.
  const byHour = breakdown === 'hour';
  const dims = ADS_REPORT_BREAKDOWNS.find((item) => item.value === breakdown)?.graph ?? [];
  const fields = `${level}_id,${level}_name,spend,impressions,${byHour ? '' : 'reach,'}clicks,ctr,cpc,actions`;
  const rowsOf = async (days: DateRange) => {
    const range = keptRange(account, days);
    if (!range) return [];
    return withExtraFields(fields, extraInsightFields({ video: !byHour }), (asked) =>
      getPaged<GraphInsight>(token, `${account.externalId}/insights`, {
        fields: asked,
        level,
        ...insightDateParams(range),
        breakdowns: dims.join(','),
      })
    );
  };
  return askMeta(account, async () => {
    const current = await rowsOf({ since, until });
    const previous =
      compareSince && compareUntil
        ? await rowsOf({ since: compareSince, until: compareUntil })
        : [];
    return { ...base, rows: reportRows(current, previous, level, breakdown) };
  });
}

/** Rows per campaign, ad set or ad, optionally split by age, place, device, hour, … */
async function report(
  scope: ClientScope,
  accountId: string,
  date: AdsOverviewDateQuery,
  level: AdsReportLevel,
  breakdown: AdsReportBreakdown,
  compare: boolean,
  options: AdsReadOptions = {}
): Promise<AdsReportResult> {
  const account = await scopedAccount(scope, accountId);
  const range = await adsRange(scope.organizationId, date);
  const before = compare ? previousAdsRange(range) : null;
  const base: ReportBase = {
    level,
    breakdown,
    since: range.since,
    until: range.until,
    datePreset: date.mode === 'preset' ? date.datePreset : null,
    compareSince: before?.since ?? null,
    compareUntil: before?.until ?? null,
  };
  if (breakdown !== 'none') {
    const tooOld = tooOldText(account, before ?? range);
    if (!keptRange(account, range)) {
      return { ...base, rows: [], notSaved: true, readAt: null, refreshing: false, notice: tooOld };
    }
    const key = `${level}:${breakdown}:${compare ? 1 : 0}:${rangeKey(date)}`;
    const { payload, info } = await savedForDates(
      metaRef(account, 'report', key),
      range,
      () => readBreakdown(account, base),
      options
    );
    return { ...payload, ...info, notice: lines(info.notice, tooOld) };
  }

  const whole = { since: before?.since ?? range.since, until: range.until };
  const numbers = await numbersFor(account, date, range, options);
  const wide = before ? await numbersFor(account, date, whole, { later: options.later }) : numbers;
  const [current, previous, entities, period] = await Promise.all([
    sumsBy(account.id, [level], numbers),
    before && before.until >= wide.since
      ? sumsBy(account.id, [level], { since: wide.since, until: before.until })
      : null,
    entitiesOf(account),
    periodFor(account, date, numbers, options),
  ]);
  return {
    ...base,
    notSaved: numbers.notSaved,
    rows: reportFromSaved({
      level,
      current: current.of(level),
      previous: previous?.of(level) ?? null,
      names: new Map(entities.map((entity) => [entity.externalId, entity.name])),
      period: period.period,
    }),
    ...numbersInfo({ ...wide, skipped: numbers.skipped }, whole, account, {
      refreshing: period.refreshing,
      laterMissing: isLaterMissing(current, entities),
      notice: period.notice,
    }),
  };
}

// ─── Audiences and catalogs ──────────────────────────────────────────────────

/** Custom audiences on this ad account (read-only; size shown as Meta's approximate range). */
async function audiences(
  scope: ClientScope,
  accountId: string,
  options: AdsReadOptions = {}
): Promise<AdsAudiencesResult> {
  const account = await scopedAccount(scope, accountId);
  const { answer, info } = await savedOrLoad<{ audiences: AdsAudienceItem[] }>(
    metaRef(account, 'audiences'),
    async () => {
      const token = requireToken(account);
      const rows = await askMeta(account, () =>
        getPaged<GraphCustomAudience>(token, `${accountId}/customaudiences`, {
          fields:
            'name,subtype,approximate_count_lower_bound,approximate_count_upper_bound,operation_status,delivery_status,time_created,time_updated',
        })
      );
      const items = rows.map((audience): AdsAudienceItem => ({
        id: audience.id,
        name: audience.name ?? audience.id,
        subtype: audience.subtype ?? 'UNKNOWN',
        sizeLower: audience.approximate_count_lower_bound
          ? Number(audience.approximate_count_lower_bound)
          : null,
        sizeUpper: audience.approximate_count_upper_bound
          ? Number(audience.approximate_count_upper_bound)
          : null,
        operationStatus: audience.operation_status?.description ?? null,
        deliveryStatus: audience.delivery_status?.description ?? null,
        createdTime: audience.time_created ?? null,
        updatedTime: audience.time_updated ?? null,
      }));
      return { audiences: items.sort((a, b) => (b.sizeUpper ?? 0) - (a.sizeUpper ?? 0)) };
    },
    { source: 'Meta', later: afterResponse, ...options }
  );
  return { ...answer.payload, ...info };
}

type Catalogs = Omit<AdsCatalogsResult, keyof SavedInfo>;

async function readCatalogs(account: AdAccount): Promise<Catalogs> {
  const token = requireToken(account);
  const { business } = await adsGraphGet<{ business?: GraphBusiness }>(token, account.externalId, {
    fields: 'business{id,name}',
  });
  if (!business?.id) return { businessId: null, businessName: null, catalogs: [] };
  const rows = await getPaged<GraphCatalog>(token, `${business.id}/owned_product_catalogs`, {
    fields: 'name,vertical,product_count,feed_count',
  }).catch((error) => {
    if (!(error instanceof HttpError) || error.status !== 403) throw error;
    throw new HttpError(403, 'The connected Facebook login may not read the catalogs.');
  });
  const catalogs = await mapPool(
    rows,
    CATALOGS_AT_ONCE,
    async (catalog): Promise<AdsCatalogItem> => {
      const sets = await getPaged<GraphProductSet>(token, `${catalog.id}/product_sets`, {
        fields: 'name,product_count',
      });
      return {
        id: catalog.id,
        name: catalog.name ?? catalog.id,
        vertical: catalog.vertical ?? null,
        productCount: catalog.product_count ?? null,
        feedCount: catalog.feed_count ?? null,
        productSets: sets.map((set) => ({
          id: set.id,
          name: set.name ?? set.id,
          productCount: set.product_count ?? null,
        })),
      };
    }
  );
  return { businessId: business.id, businessName: business.name ?? null, catalogs };
}

/** Catalogs owned by this ad account's business, with product sets and basic health. */
async function catalogs(
  scope: ClientScope,
  accountId: string,
  options: AdsReadOptions = {}
): Promise<AdsCatalogsResult> {
  const account = await scopedAccount(scope, accountId);
  const { answer, info } = await savedOrLoad<Catalogs>(
    metaRef(account, 'catalogs'),
    () => askMeta(account, () => readCatalogs(account)),
    { source: 'Meta', later: afterResponse, ...options }
  );
  return { ...answer.payload, ...info };
}

export const adsReads = { overview, entityHistory, report, audiences, catalogs };
