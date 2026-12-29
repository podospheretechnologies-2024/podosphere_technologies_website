import 'server-only';
import { after } from 'next/server';
import type { Prisma } from '@/generated/prisma/client';
import { decrypt } from '@/shared/lib/crypto';
import { DEFAULT_ORG_TIMEZONE, lastDays } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { ADS_DATE_PRESETS, ADS_LEAD_ACTION_TYPES } from '../../config/ads';
import type { AdsReportLevel } from '../../types/ads';
import { localDay, shiftDay } from '../growth/growth-metrics';
import { softParseGraphList } from '../integrations/providers/meta/graph-soft-parse';
import {
  LOCK_MS,
  readSaved,
  refreshSaved,
  WaitUntilError,
  type SavedRef,
} from '../saved-answers/saved-answer';
import { StoppedError } from '../saved-answers/stop';
import { ecommerceFromInsight, firstActionNumber } from './ads-ecommerce';
import { toExtraMetrics } from './ads-extra-metrics';
import {
  AdsAuthError,
  AdsGraphError,
  AdsLimitError,
  getList,
  insightDateParams,
  INVALID_PARAMETER_CODE,
  isAccessLost,
  isMaybeTooMuch,
  mapPool,
  withExtraFields,
} from './ads-graph';
import type { GraphAd, GraphAdSet, GraphInsight } from './ads-graph-map';
import {
  adDetails,
  adSetDetails,
  campaignDetails,
  CHANGE_HOLDS_MS,
  cutText,
  LATER_COUNTS,
  MAX_NAME,
  type AdEntityDetails,
  type MetaPeriodAnswer,
  type PeriodRow,
} from './ads-saved';
import {
  ECOMMERCE_BACKFILL_DAYS,
  ECOMMERCE_BACKFILL_KIND,
  INSIGHTS_SYNC_KIND,
} from './ads-sync-kinds';
import {
  adCampaignNodeSchema,
  adInsightRowSchema,
  adNodeSchema,
  adSetNodeSchema,
  type AdInsightRow,
  type AdSetNode,
} from './ads.graph.schema';

/*
 * Brings Meta's campaigns and numbers into our tables, for one ad account at a time. The worker, the
 * first look at an account and the Refresh button all come through here, so one account is never read
 * twice at the same moment, and a limit of Meta stops all of them.
 */

export interface SyncAccount {
  id: string;
  organizationId: string;
  externalId: string;
  /** Meta counts its days in this zone. */
  timezoneName: string;
  refreshNeeded: boolean;
}

/** Saved answer "sync/structure": when each list of Meta was last read to its end. */
export interface StructureSync {
  listedAt: Partial<Record<AdsReportLevel, string>>;
}

/** Saved answer "sync/numbers": which days are in the daily rows. */
export interface NumbersSync {
  /** First day from which nothing is missing (YYYY-MM-DD). */
  from: string | null;
  /** Start of the last read of the 28 days that Meta can still change. */
  longAt: string | null;
  /** Start of the last read that had today in it. Reading older days does not make numbers newer. */
  newestAt: string | null;
  /** Set while Meta refuses the days before `from`: when it was last asked for them. */
  backFailedAt?: string;
}

type Refreshed<T> = Awaited<ReturnType<typeof refreshSaved<T>>>;

export const metaRef = (account: SyncAccount, kind: string, key = ''): SavedRef => ({
  organizationId: account.organizationId,
  provider: 'meta_ads',
  accountId: account.id,
  kind,
  key,
});
export const structureRef = (account: SyncAccount) => metaRef(account, 'sync', 'structure');
export const numbersRef = (account: SyncAccount) => metaRef(account, 'sync', 'numbers');

const DAY_MS = 86_400_000;
/** Longer than one piece of 30 days takes; after a restart in the middle nobody waits longer. */
const FIRST_READ_LOCK_MS = 15 * 60_000;
/** Older days that Meta refused are asked again after this time, not every hour. */
const BACK_AGAIN_MS = 6 * 60 * 60_000;
/** Without a word from Meta about how long a limit lasts. */
const LIMIT_WAIT_MS = 30 * 60_000;
const PIECE_DAYS = 30;
/** Meta does not change numbers after this many days. */
export const SETTLED_DAYS = 28;
const USUAL_DAYS = 2;
const QUIET_DAYS = 7;
/** Meta keeps the numbers of 37 months. A day less, so the first day is never refused. */
const MAX_MONTHS_BACK = 37;
const INSIGHTS_PAGE_SIZE = 500;
const STRUCTURE_MAX_PAGES = 50;
const AT_ONCE = 8;

export const accountDay = (account: SyncAccount, at = new Date()) =>
  localDay(at, account.timezoneName || DEFAULT_ORG_TIMEZONE);
const daysFrom = (first: string, last: string) =>
  Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS);
const latest = (a: string, b: string) => (a > b ? a : b);

/** The first day Meta can still be asked for. */
export function oldestDay(account: SyncAccount, now = new Date()): string {
  const [year, month, day] = accountDay(account, now).split('-').map(Number);
  // Day 0 of a month is the last day of the one before; a short month may not end up a month later.
  const lastOfMonth = new Date(Date.UTC(year, month - MAX_MONTHS_BACK, 0)).getUTCDate();
  const date = new Date(
    Date.UTC(year, month - 1 - MAX_MONTHS_BACK, Math.min(day, lastOfMonth) + 1)
  );
  return date.toISOString().slice(0, 10);
}

// ─── Login and limits ────────────────────────────────────────────────────────

/** Runs work after the response of a page. A worker or a script has none: there it starts at once. */
export function afterResponse(run: () => Promise<unknown>): void {
  const quiet = async () => {
    await run().catch((error) => console.error('[ads] background read', error));
  };
  try {
    after(quiet);
  } catch {
    void quiet();
  }
}

/** The stored login of one ad account, never the one of the server. Null when there is none. */
export function accountToken(row: { accessTokenEncrypted: string | null }): string | null {
  if (!row.accessTokenEncrypted) return null;
  try {
    return decrypt(row.accessTokenEncrypted);
  } catch {
    return null;
  }
}

/** Notes that somebody has to connect the account again, and tells the workspace once. */
export async function markRefreshNeeded(accountId: string): Promise<void> {
  const result = await prisma.adAccount.updateMany({
    where: { id: accountId, refreshNeeded: false },
    data: { refreshNeeded: true },
  });
  if (result.count === 0) return;
  const account = await prisma.adAccount.findUnique({
    where: { id: accountId },
    select: { organizationId: true, name: true, externalId: true },
  });
  if (!account) return;
  const { notificationService } = await import('../notifications/notification.service');
  void notificationService
    .tokenExpired(
      account.organizationId,
      account.name || account.externalId,
      '/dashboard/social/ads'
    )
    .catch((error) => console.error('[ads] token_expired notify failed', error));
}

const LIMIT_TEXT = 'Meta rate limit reached for this ad account.';

/**
 * Every read of an account goes through this. While a limit of Meta lasts, nothing of the account is
 * asked; a login that does not work any more is noted.
 */
export async function askMeta<T>(account: SyncAccount, run: () => Promise<T>): Promise<T> {
  const [stop] = await prisma.socialSavedAnswer.findMany({
    where: { provider: 'meta_ads', accountId: account.id, blockedUntil: { gt: new Date() } },
    select: { blockedUntil: true },
    orderBy: { blockedUntil: 'desc' },
    take: 1,
  });
  if (stop?.blockedUntil) throw new WaitUntilError(LIMIT_TEXT, stop.blockedUntil);
  let value: T;
  try {
    value = await run();
  } catch (error) {
    if (error instanceof AdsLimitError) {
      throw new WaitUntilError(
        LIMIT_TEXT,
        new Date(Date.now() + (error.regainMs ?? LIMIT_WAIT_MS))
      );
    }
    if (error instanceof AdsAuthError) await markRefreshNeeded(account.id);
    // fetch itself: no connection.
    if (error instanceof TypeError) throw new HttpError(502, 'Meta could not be reached.');
    throw error;
  }
  if (account.refreshNeeded) {
    await prisma.adAccount.updateMany({
      where: { id: account.id, refreshNeeded: true },
      data: { refreshNeeded: false },
    });
  }
  return value;
}

/** Waits for all, then fails with the first error: nothing goes on behind a failed read. */
async function all<T extends readonly unknown[]>(work: {
  [K in keyof T]: Promise<T[K]>;
}): Promise<T> {
  const results = await Promise.allSettled(work);
  // A limit says how long to wait, so it is the most useful one.
  const failed = results.filter((result) => result.status === 'rejected').map((r) => r.reason);
  if (failed.length > 0) {
    throw (
      failed.find((error) => error instanceof AdsLimitError || error instanceof WaitUntilError) ??
      failed[0]
    );
  }
  return results.map((result) => (result as PromiseFulfilledResult<unknown>).value) as never;
}

/**
 * After somebody connected these accounts again: what failed with the old login, or was refused to
 * it, is asked at the next chance. A limit stays: that is not about the login.
 */
export async function forgetRefusals(adAccountIds: string[]): Promise<void> {
  if (adAccountIds.length === 0) return;
  const rows = { provider: 'meta_ads', accountId: { in: adAccountIds } };
  await prisma.socialSavedAnswer.updateMany({
    where: { ...rows, lastError: { not: null } },
    data: { lastError: null, attemptAt: null },
  });
  const numbers = await prisma.socialSavedAnswer.findMany({
    where: { ...rows, kind: 'sync', key: 'numbers' },
    select: { id: true, readAt: true, payload: true },
  });
  for (const { id, readAt, payload } of numbers) {
    const { backFailedAt, ...rest } = (payload ?? {}) as Partial<NumbersSync>;
    if (!backFailedAt) continue;
    await prisma.socialSavedAnswer.updateMany({
      // Not over the answer of a read that ended in the meantime.
      where: { id, readAt },
      data: { payload: rest },
    });
  }
}

/** One list of the ad account. When Meta shuts the login out, that is said in our own words. */
async function getAccountList<T>(
  account: SyncAccount,
  token: string,
  edge: string,
  params: Record<string, string | number>,
  options: { pageSize?: number; maxPages?: number }
) {
  try {
    return await getList<T>(token, `${account.externalId}/${edge}`, params, options);
  } catch (error) {
    if (!isAccessLost(error)) throw error;
    throw new AdsAuthError(
      'Meta does not let the connected login into this ad account any more. Reconnect it from the Ads page.'
    );
  }
}

// ─── Campaigns, ad sets and ads ──────────────────────────────────────────────

const CAMPAIGN_FIELDS =
  'id,name,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,bid_strategy';
const AD_SET_FIELDS =
  'id,name,effective_status,campaign_id,daily_budget,lifetime_budget,start_time,end_time,bid_strategy,attribution_spec,targeting';
const AD_FIELDS =
  'id,name,effective_status,adset_id,campaign_id,creative{id,name,title,body,thumbnail_url,image_url,object_story_spec,asset_feed_spec}';

interface LearningState {
  learningStatus: string | null;
  learningSince: Date | null;
}

const LEARNING_STATUSES = new Set(['LEARNING', 'SUCCESS', 'FAIL']);

/** Unknown or missing learning info is stored as null, so an old "LEARNING" never sticks. */
function learningState(info: AdSetNode['learning_stage_info']): LearningState {
  const status = info?.status?.toUpperCase() ?? '';
  const seconds = Number(info?.last_sig_edit_ts);
  return {
    learningStatus: LEARNING_STATUSES.has(status) ? status : null,
    // Upper limit: a value in milliseconds would be a year MySQL refuses, failing the whole sync.
    learningSince: seconds > 0 && seconds < 1e11 ? new Date(seconds * 1000) : null,
  };
}

/**
 * Ad sets with Meta's learning state; if that call fails, the plain ad sets. `keepLearning`: the
 * failure was a passing one, so the stored state stays instead of a LEARNING ad set looking ready.
 */
async function listAdSets(account: SyncAccount, token: string) {
  const load = (fields: string) =>
    getAccountList<unknown>(
      account,
      token,
      'adsets',
      { fields },
      { maxPages: STRUCTURE_MAX_PAGES }
    );
  try {
    return { ...(await load(`${AD_SET_FIELDS},learning_stage_info`)), keepLearning: false };
  } catch (error) {
    const passing = error instanceof AdsAuthError || error instanceof AdsLimitError;
    if (!(error instanceof HttpError) || passing) throw error;
    console.warn(`[ads] No learning info for ${account.externalId}: ${error.message}`);
    const refused = error instanceof AdsGraphError && error.graphCode === INVALID_PARAMETER_CODE;
    return { ...(await load(AD_SET_FIELDS)), keepLearning: !refused };
  }
}

interface EntityRow {
  level: AdsReportLevel;
  externalId: string;
  parentId: string | null;
  name: string;
  status: string;
  objective: string | null;
  dailyBudget: string | null;
  details: AdEntityDetails;
  /** Ad sets only; left out when Meta's answer could not be read. */
  learning?: LearningState;
}

const olderThan = (at: Date) => ({ OR: [{ readAt: null }, { readAt: { lt: at } }] });

/** Only over a row that is older than this read: a change made here in the meantime stays. */
async function writeEntity(adAccountId: string, startedAt: Date, row: EntityRow): Promise<void> {
  const { externalId, learning, details, name, ...rest } = row;
  const data = {
    ...rest,
    ...learning,
    name: cutText(name, MAX_NAME),
    details: JSON.parse(JSON.stringify(details)) as Prisma.InputJsonObject,
    readAt: startedAt,
  };
  const { count } = await prisma.adEntity.updateMany({
    where: { adAccountId, externalId, ...olderThan(startedAt) },
    data,
  });
  if (count > 0) return;
  const created = await prisma.adEntity.createMany({
    data: [{ adAccountId, externalId, ...data }],
    skipDuplicates: true,
  });
  if (created.count > 0 || row.status === 'PAUSED') return;
  // Turned on here a moment ago, and Meta says more than on or off: "its campaign is paused",
  // "in review". That is not the old value.
  await prisma.adEntity.updateMany({
    where: {
      adAccountId,
      externalId,
      status: 'ACTIVE',
      readAt: { gte: startedAt, lt: new Date(+startedAt + CHANGE_HOLDS_MS) },
    },
    data: { status: row.status },
  });
}

/** One row that the database refuses must not stop the others, nor take the ad off the page. */
async function saveEntity(adAccountId: string, startedAt: Date, row: EntityRow): Promise<void> {
  try {
    await writeEntity(adAccountId, startedAt, row);
  } catch (error) {
    console.error(`[ads] Could not save ${row.level} ${row.externalId}`, error);
    // Fails as well when the database is gone: then nothing of this read counts.
    await prisma.adEntity.updateMany({
      where: { adAccountId, externalId: row.externalId, ...olderThan(startedAt) },
      data: { status: row.status, readAt: startedAt },
    });
  }
}

async function readStructure(
  account: SyncAccount,
  token: string,
  saved: StructureSync | null
): Promise<StructureSync> {
  const startedAt = new Date();
  const edge = (name: string) => `${account.externalId}/${name}`;
  const options = { maxPages: STRUCTURE_MAX_PAGES };
  const [campaigns, adSets, ads] = await all([
    getAccountList<unknown>(account, token, 'campaigns', { fields: CAMPAIGN_FIELDS }, options),
    listAdSets(account, token),
    getAccountList<unknown>(account, token, 'ads', { fields: AD_FIELDS }, options),
  ]);

  const rows: EntityRow[] = [
    ...softParseGraphList(adCampaignNodeSchema, campaigns.rows, `ads.${edge('campaigns')}`).map(
      (node): EntityRow => ({
        level: 'campaign',
        externalId: node.id,
        parentId: null,
        name: node.name ?? node.id,
        status: node.effective_status ?? 'UNKNOWN',
        objective: node.objective ?? null,
        dailyBudget: node.daily_budget || null,
        details: campaignDetails(node),
      })
    ),
    ...softParseGraphList(adSetNodeSchema, adSets.rows, `ads.${edge('adsets')}`).map(
      (node): EntityRow => ({
        level: 'adset',
        externalId: node.id,
        parentId: node.campaign_id ?? null,
        name: node.name ?? node.id,
        status: node.effective_status ?? 'UNKNOWN',
        objective: null,
        dailyBudget: node.daily_budget || null,
        details: adSetDetails(node as unknown as GraphAdSet),
        learning: adSets.keepLearning ? undefined : learningState(node.learning_stage_info),
      })
    ),
    ...softParseGraphList(adNodeSchema, ads.rows, `ads.${edge('ads')}`).map((node): EntityRow => ({
      level: 'ad',
      externalId: node.id,
      parentId: node.adset_id ?? node.campaign_id ?? null,
      name: node.name ?? node.id,
      status: node.effective_status ?? 'UNKNOWN',
      objective: null,
      dailyBudget: null,
      details: adDetails(node as unknown as GraphAd),
    })),
  ];
  await mapPool(rows, AT_ONCE, (row) => saveEntity(account.id, startedAt, row));

  const at = startedAt.toISOString();
  return {
    listedAt: {
      ...saved?.listedAt,
      // A list that was cut off does not say what is gone.
      ...(campaigns.complete ? { campaign: at } : {}),
      ...(adSets.complete ? { adset: at } : {}),
      ...(ads.complete ? { ad: at } : {}),
    },
  };
}

/** Three calls: every campaign, ad set and ad with what the page shows of it. Never throws. */
export function syncAccountStructure(
  account: SyncAccount,
  token: string
): Promise<Refreshed<StructureSync>> {
  return refreshSaved<StructureSync>(structureRef(account), (saved) =>
    askMeta(account, () => readStructure(account, token, saved))
  );
}

// ─── Numbers per day ─────────────────────────────────────────────────────────

type DailyLevel = 'account' | AdsReportLevel;

const DAILY_FIELDS =
  'date_start,spend,impressions,reach,clicks,cpc,ctr,frequency,actions,action_values';
/** Kept apart: when Meta refuses one of them, the numbers above still come. */
const LATER_FIELDS = [
  'inline_link_clicks',
  'outbound_clicks',
  'video_thruplay_watched_actions',
  'video_p25_watched_actions',
  'video_p50_watched_actions',
  'video_p75_watched_actions',
  'video_p100_watched_actions',
].join(',');

const count = (value: string | number | null | undefined) => Math.round(Number(value) || 0);
const decimal = (value: string | undefined, digits: number) =>
  value ? (Number(value) || 0).toFixed(digits) : null;

/** One day of one thing, as our table has it. `withLater`: Meta was asked for the later counts. */
export function toDailyRow(insight: AdInsightRow, withLater: boolean) {
  const extra = toExtraMetrics(insight as unknown as GraphInsight);
  return {
    spend: (Number(insight.spend) || 0).toFixed(2),
    impressions: BigInt(count(insight.impressions)),
    reach: BigInt(count(insight.reach)),
    clicks: count(insight.clicks),
    leads: count(firstActionNumber(insight.actions, ADS_LEAD_ACTION_TYPES)),
    ...ecommerceFromInsight(insight),
    cpc: decimal(insight.cpc, 4),
    ctr: decimal(insight.ctr, 4),
    frequency: decimal(insight.frequency, 4),
    // Meta leaves a count of 0 out.
    linkClicks: withLater ? count(insight.inline_link_clicks) : null,
    outboundClicks: withLater ? count(extra.outboundClicks) : null,
    landingPageViews: withLater ? count(extra.landingPageViews) : null,
    conversations: withLater ? count(extra.conversationsStarted) : null,
    thruPlays: withLater ? count(extra.thruPlays) : null,
    video25: withLater ? count(extra.video25) : null,
    video50: withLater ? count(extra.video50) : null,
    video75: withLater ? count(extra.video75) : null,
    video100: withLater ? count(extra.video100) : null,
  };
}

type DailyValues = ReturnType<typeof toDailyRow>;
interface DailyRow extends DailyValues {
  entityId: string;
  day: string;
}

const isLater = (column: string) => (LATER_COUNTS as readonly string[]).includes(column);

const same = (a: unknown, b: unknown) =>
  a === null || b === null ? a === b : Number(a) === Number(b);

/** Writes only what is new or different; the rest gets the time of this read in one update. */
async function saveDaily(
  account: SyncAccount,
  level: DailyLevel,
  rows: DailyRow[],
  range: { since: string; until: string },
  startedAt: Date
): Promise<void> {
  if (rows.length === 0) return;
  const entityIds = [...new Set(rows.map((row) => row.entityId))];
  const known = await prisma.adInsightDaily.findMany({
    where: {
      level,
      entityId: { in: entityIds },
      date: { gte: new Date(range.since), lte: new Date(range.until) },
    },
  });
  const keyOf = (entityId: string, day: string) => `${entityId}:${day}`;
  const byKey = new Map(
    known.map((row) => [keyOf(row.entityId, row.date.toISOString().slice(0, 10)), row])
  );
  const created: Prisma.AdInsightDailyCreateManyInput[] = [];
  const changed: Prisma.PrismaPromise<unknown>[] = [];
  const unchanged: string[] = [];
  for (const { entityId, day, ...values } of rows) {
    const data = { ...values, adAccountId: account.id, fetchedAt: startedAt };
    const row = byKey.get(keyOf(entityId, day));
    // A later count that was not asked this time keeps what an earlier read brought.
    const news = Object.entries(values).filter(
      ([column, value]) => value !== null || !isLater(column)
    );
    if (!row) {
      created.push({ ...data, level, entityId, date: new Date(day) });
    } else if (
      row.adAccountId !== account.id ||
      news.some(([column, value]) => !same(value, row[column as keyof typeof row]))
    ) {
      changed.push(
        prisma.adInsightDaily.update({
          where: { id: row.id },
          data: { ...Object.fromEntries(news), adAccountId: account.id, fetchedAt: startedAt },
        })
      );
    } else {
      unchanged.push(row.id);
    }
  }
  const CHUNK = 500;
  for (let start = 0; start < created.length; start += CHUNK) {
    await prisma.adInsightDaily.createMany({
      data: created.slice(start, start + CHUNK),
      skipDuplicates: true,
    });
  }
  for (let start = 0; start < changed.length; start += 100) {
    await prisma.$transaction(changed.slice(start, start + 100));
  }
  for (let start = 0; start < unchanged.length; start += CHUNK) {
    await prisma.adInsightDaily.updateMany({
      where: { id: { in: unchanged.slice(start, start + CHUNK) } },
      data: { fetchedAt: startedAt },
    });
  }
}

async function readDailyLevel(
  account: SyncAccount,
  token: string,
  level: DailyLevel,
  range: { since: string; until: string }
): Promise<DailyRow[]> {
  let withLater = false;
  const insights = await withExtraFields(
    level === 'account' ? DAILY_FIELDS : `${level}_id,${DAILY_FIELDS}`,
    LATER_FIELDS,
    async (fields) => {
      withLater = fields.endsWith(LATER_FIELDS);
      const { rows, complete } = await getAccountList<GraphInsight>(
        account,
        token,
        'insights',
        { level, ...insightDateParams(range), time_increment: 1, fields },
        { pageSize: INSIGHTS_PAGE_SIZE, maxPages: STRUCTURE_MAX_PAGES }
      );
      if (!complete) throw new TooManyRowsError();
      return rows;
    },
    { onlyWhenRefused: true }
  );
  return softParseGraphList(
    adInsightRowSchema,
    insights,
    `ads.insights:${account.externalId}:${level}`
  ).flatMap((insight) => {
    const entityId = level === 'account' ? account.externalId : insight[`${level}_id`];
    const day = insight.date_start;
    if (!entityId || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
    return [{ entityId, day, ...toDailyRow(insight, withLater) }];
  });
}

/** The list was cut off: fewer days have to be asked at once. */
class TooManyRowsError extends Error {}

const fewerDaysCanHelp = (error: unknown) =>
  error instanceof TooManyRowsError || isMaybeTooMuch(error);

/**
 * Reads and saves these days of one level. When Meta refuses them, they are asked in two halves,
 * where that can help. One day that fails ends it.
 */
async function syncLevel(
  account: SyncAccount,
  token: string,
  level: DailyLevel,
  range: DateRange
): Promise<void> {
  const startedAt = new Date();
  let rows: DailyRow[];
  try {
    rows = await readDailyLevel(account, token, level, range);
  } catch (error) {
    const days = daysFrom(range.since, range.until) + 1;
    if (days < 2 || !fewerDaysCanHelp(error)) throw error;
    const middle = shiftDay(range.until, 1 - Math.floor(days / 2));
    await syncLevel(account, token, level, { since: middle, until: range.until });
    await syncLevel(account, token, level, { since: range.since, until: shiftDay(middle, -1) });
    return;
  }
  await saveDaily(account, level, rows, range, startedAt);
}

/**
 * Every level that came is saved. Fails when one did not: these days are not complete then. The
 * account itself goes first: when Meta refuses that, the others would only cost calls.
 */
async function readDays(account: SyncAccount, token: string, range: DateRange): Promise<void> {
  await syncLevel(account, token, 'account', range);
  await all([
    syncLevel(account, token, 'campaign', range),
    syncLevel(account, token, 'adset', range),
    syncLevel(account, token, 'ad', range),
  ]);
}

/** Four calls (account, campaigns, ad sets, ads) per 30 days, the newest days first. */
async function syncDays(
  account: SyncAccount,
  token: string,
  since: string,
  until: string
): Promise<void> {
  for (let last = until; last >= since; last = shiftDay(last, -PIECE_DAYS)) {
    await readDays(account, token, {
      since: latest(since, shiftDay(last, 1 - PIECE_DAYS)),
      until: last,
    });
  }
}

/** Days to read again: `usual`, or back to the last read when a login was broken for longer. */
export function daysToRead(newestDay: string | null, today: string, usual: number): number {
  const missed = newestDay ? daysFrom(newestDay, today) + 1 : ECOMMERCE_BACKFILL_DAYS;
  return Math.min(Math.max(usual, missed), ECOMMERCE_BACKFILL_DAYS);
}

/**
 * The newest days, inside a lock of "sync/numbers". The first read of all brings 30 days, the one of
 * every day 28. When Meta refuses one of the older days in it, the newest ones alone still count.
 */
async function readNewest(
  account: SyncAccount,
  token: string,
  saved: NumbersSync | null,
  startedAt = new Date()
): Promise<NumbersSync> {
  const today = accountDay(account, startedAt);
  const at = startedAt.toISOString();
  const from = saved?.from ?? null;
  const newestDay = from && saved?.newestAt ? accountDay(account, new Date(saved.newestAt)) : null;
  const daysOf = (usual: number) => (from ? daysToRead(newestDay, today, usual) : usual);
  const few = daysOf(USUAL_DAYS);
  const days = from ? daysOf(isLongDue(saved!, startedAt) ? SETTLED_DAYS : USUAL_DAYS) : PIECE_DAYS;
  let since = shiftDay(today, 1 - days);
  try {
    await syncDays(account, token, since, today);
  } catch (error) {
    if (few >= days || !fewerDaysCanHelp(error)) throw error;
    console.error(`[ads] Older days of ${account.externalId} were refused`, error);
    since = shiftDay(today, 1 - few);
    await syncDays(account, token, since, today);
  }
  return {
    ...saved,
    // A hole of more than 90 days stays a hole: what is before it does not count any more.
    from: from && newestDay && since <= newestDay ? from : since,
    // Also when it was refused: the next try is tomorrow.
    longAt: days >= SETTLED_DAYS ? at : (saved?.longAt ?? null),
    newestAt: at,
  };
}

const isLongDue = (saved: NumbersSync, now: Date) =>
  !saved.longAt || +now - Date.parse(saved.longAt) > DAY_MS;

/** Meta refused the older days a while ago: asking again now would only cost calls. */
export const backFailedLately = (saved: NumbersSync) =>
  Boolean(saved.backFailedAt) && Date.now() - Date.parse(saved.backFailedAt!) < BACK_AGAIN_MS;

/** Meta itself said no to these days. Without a code it was no word of Meta: the connection, say. */
const isRefusal = (error: unknown) =>
  error instanceof TooManyRowsError ||
  (error instanceof AdsGraphError && error.graphCode !== undefined);

/**
 * Reads 30 days at a time backwards from the first saved day to `since`. Every piece is saved, so a
 * stop in the middle loses nothing. Gives why it stopped, null when all is well. That is no error of
 * "sync/numbers": the newest days are there, and the page must not say otherwise.
 */
export async function syncNumbersBack(
  account: SyncAccount,
  token: string,
  since: string
): Promise<unknown> {
  const target = latest(since, oldestDay(account));
  let { payload } = await readSaved<NumbersSync>(numbersRef(account));
  let refused: unknown = null;
  while (payload?.from && payload.from > target) {
    const result: Refreshed<NumbersSync> = await refreshSaved<NumbersSync>(
      numbersRef(account),
      async (saved) => {
        const from = saved!.from!;
        if (from <= target) return saved!;
        const start = latest(target, shiftDay(from, -PIECE_DAYS));
        try {
          await askMeta(account, () => syncDays(account, token, start, shiftDay(from, -1)));
        } catch (error) {
          // A limit holds for everything of the account, so that one is saved as the error.
          if (error instanceof WaitUntilError || error instanceof StoppedError) throw error;
          refused = error;
          // Anything else but a refusal can be over in an hour, when the job comes again.
          return isRefusal(error) ? { ...saved!, backFailedAt: new Date().toISOString() } : saved!;
        }
        return { ...saved!, from: start, backFailedAt: undefined };
      },
      { lockMs: FIRST_READ_LOCK_MS }
    );
    if (!result.ran || result.error || refused) return refused ?? result.error;
    payload = result.answer.payload;
  }
  return null;
}

const firstOfFull = (today: string) => shiftDay(today, 1 - ECOMMERCE_BACKFILL_DAYS);

/** Nothing was spent in a week and no ad is on: reading it once a day is enough. */
async function isQuiet(account: SyncAccount, today: string): Promise<boolean> {
  const [spent, running] = await Promise.all([
    prisma.adInsightDaily.findFirst({
      where: {
        adAccountId: account.id,
        level: 'campaign',
        date: { gte: new Date(shiftDay(today, 1 - QUIET_DAYS)) },
        spend: { gt: 0 },
      },
      select: { id: true },
    }),
    prisma.adEntity.findFirst({
      where: { adAccountId: account.id, level: 'ad', status: 'ACTIVE' },
      select: { id: true },
    }),
  ]);
  return !spent && !running;
}

/**
 * Notes for the reports (`adsCoverage`) that the last 90 days are complete. Only called when they
 * are. `backfillDoneAt` stays at the first full read as long as no day was missed since.
 */
async function markInsightsRead(account: SyncAccount, at: Date): Promise<void> {
  const keyOf = (kind: string) => ({ adAccountId_kind: { adAccountId: account.id, kind } });
  const row = { organizationId: account.organizationId, adAccountId: account.id };
  const [read, ecommerce] = await Promise.all([
    prisma.socialSyncState.findUnique({ where: keyOf(INSIGHTS_SYNC_KIND) }),
    prisma.socialSyncState.findUnique({ where: keyOf(ECOMMERCE_BACKFILL_KIND) }),
  ]);
  const hole =
    !read?.lastSuccessAt || +at - +read.lastSuccessAt > (ECOMMERCE_BACKFILL_DAYS - 1) * DAY_MS;
  const done = {
    lastRunAt: at,
    lastSuccessAt: at,
    ...(!read?.backfillDoneAt || hole ? { backfillDoneAt: at } : {}),
  };
  await prisma.socialSyncState.upsert({
    where: keyOf(INSIGHTS_SYNC_KIND),
    update: done,
    create: { ...row, kind: INSIGHTS_SYNC_KIND, ...done },
  });
  if (ecommerce?.backfillDoneAt) return;
  const full = { backfillDoneAt: at, lastRunAt: at, lastSuccessAt: at };
  await prisma.socialSyncState.upsert({
    where: keyOf(ECOMMERCE_BACKFILL_KIND),
    update: full,
    create: { ...row, kind: ECOMMERCE_BACKFILL_KIND, ...full },
  });
}

/**
 * After a read of the newest days or of older ones. When the last 90 days were complete before and
 * no day was missed since, a good read of the newest days is all it takes to be up to date.
 */
export async function noteNumbersRead(account: SyncAccount): Promise<void> {
  const { payload } = await readSaved<NumbersSync>(numbersRef(account));
  if (!payload?.from || !payload.newestAt) return;
  const at = new Date(payload.newestAt);
  if (payload.from <= firstOfFull(accountDay(account, at))) return markInsightsRead(account, at);
  const { id: adAccountId } = account;
  const before = await prisma.socialSyncState.findUnique({
    where: { adAccountId_kind: { adAccountId, kind: INSIGHTS_SYNC_KIND } },
  });
  if (!before?.backfillDoneAt || !before.lastSuccessAt || before.lastSuccessAt >= at) return;
  if (payload.from > accountDay(account, before.lastSuccessAt)) return;
  await prisma.socialSyncState.update({
    where: { adAccountId_kind: { adAccountId, kind: INSIGHTS_SYNC_KIND } },
    data: { lastRunAt: at, lastSuccessAt: at },
  });
}

/** The hourly read of one account. Never throws; gives why it stopped, null when all is well. */
export async function syncAccountNumbers(account: SyncAccount, token: string): Promise<unknown> {
  const now = new Date();
  const today = accountDay(account, now);
  const { payload } = await readSaved<NumbersSync>(numbersRef(account));
  const long = !payload?.from || isLongDue(payload, now);
  const readToday =
    Boolean(payload?.newestAt) && accountDay(account, new Date(payload!.newestAt!)) === today;

  if (long || !readToday || !(await isQuiet(account, today))) {
    const result = await refreshSaved<NumbersSync>(
      numbersRef(account),
      (saved) => askMeta(account, () => readNewest(account, token, saved)),
      { lockMs: payload?.from ? LOCK_MS : FIRST_READ_LOCK_MS }
    );
    if (!result.ran || result.error) return result.error;
  }
  // Before the older days: those can take long, or fail.
  await noteNumbersRead(account);
  let error: unknown = null;
  if (!payload || !backFailedLately(payload)) {
    error = await syncNumbersBack(account, token, firstOfFull(today));
    await noteNumbersRead(account);
  }
  if (long) await syncOpenedPeriods(account, token);
  return error;
}

// ─── Numbers of a whole period ───────────────────────────────────────────────

export interface DateRange {
  since: string;
  until: string;
}

const PERIOD_FIELDS = 'reach,frequency';
const PERIOD_EXTRAS = 'results,cost_per_result,video_avg_time_watched_actions';
/** Meta gives these for single ads only. */
const RANKING_FIELDS = 'quality_ranking,engagement_rate_ranking,conversion_rate_ranking';

function toPeriodRow(level: DailyLevel, row: GraphInsight): PeriodRow {
  const extra = toExtraMetrics(row);
  const value = (raw: string | undefined) => (raw == null ? null : Number(raw) || 0);
  return {
    reach: value(row.reach),
    frequency: value(row.frequency),
    goalResults: extra.goalResults,
    goalLabel: extra.goalLabel,
    costPerGoalResult: extra.costPerGoalResult,
    videoAverageSeconds: extra.videoAverageSeconds,
    ...(level === 'ad'
      ? {
          qualityRanking: extra.qualityRanking,
          engagementRanking: extra.engagementRanking,
          conversionRanking: extra.conversionRanking,
        }
      : {}),
  };
}

/** Four calls for what can't be added up over days. Only through `askMeta`. */
export async function readPeriod(
  account: SyncAccount,
  token: string,
  range: DateRange
): Promise<MetaPeriodAnswer> {
  const ofLevel = (level: DailyLevel) => {
    const load = async (fields: string) => {
      const { rows } = await getAccountList<GraphInsight>(
        account,
        token,
        'insights',
        { level, ...insightDateParams(range), fields },
        { pageSize: INSIGHTS_PAGE_SIZE }
      );
      return rows;
    };
    if (level === 'account') return load(PERIOD_FIELDS);
    const extras = level === 'ad' ? `${PERIOD_EXTRAS},${RANKING_FIELDS}` : PERIOD_EXTRAS;
    return withExtraFields(`${level}_id,${PERIOD_FIELDS}`, extras, load);
  };
  const [total, campaigns, adSets, ads] = await all([
    ofLevel('account'),
    ofLevel('campaign'),
    ofLevel('adset'),
    ofLevel('ad'),
  ]);
  const byId = (level: AdsReportLevel, rows: GraphInsight[]) =>
    Object.fromEntries(
      rows.flatMap((row) => {
        const id = row[`${level}_id`];
        return id ? [[id, toPeriodRow(level, row)]] : [];
      })
    );
  return {
    ...range,
    account: total[0] ? toPeriodRow('account', total[0]) : null,
    campaign: byId('campaign', campaigns),
    adset: byId('adset', adSets),
    ad: byId('ad', ads),
  };
}

/** Reads the periods again that somebody opened this week, as far as their numbers can change. */
async function syncOpenedPeriods(account: SyncAccount, token: string): Promise<void> {
  const opened = await prisma.socialSavedAnswer.findMany({
    where: {
      provider: 'meta_ads',
      accountId: account.id,
      kind: 'period',
      openedAt: { gte: new Date(Date.now() - 7 * DAY_MS) },
    },
    select: { key: true },
  });
  if (opened.length === 0) return;
  const org = await prisma.organization.findUnique({
    where: { id: account.organizationId },
    select: { timeZone: true },
  });
  for (const { key } of opened) {
    const preset = ADS_DATE_PRESETS.find(({ value }) => value === key);
    const window = preset && lastDays(preset.days, org?.timeZone || DEFAULT_ORG_TIMEZONE);
    const [since, until] = window ? [window.fromDay, window.toDay] : key.split('_');
    if (!until || until < shiftDay(accountDay(account), 1 - SETTLED_DAYS)) continue;
    const range = { since: latest(since, oldestDay(account)), until };
    const { error } = await refreshSaved<MetaPeriodAnswer>(metaRef(account, 'period', key), () =>
      askMeta(account, () => readPeriod(account, token, range))
    );
    if (error instanceof WaitUntilError || error instanceof StoppedError) return;
  }
}

// ─── What a person asks for ──────────────────────────────────────────────────

/**
 * Everything of one page at once: the lists (3 calls), the newest days (4) and the period (4). For
 * the first look at an account and for Refresh. `period`: null when Meta has none of its days.
 */
export async function refreshAccount(
  account: SyncAccount,
  token: string,
  period: { key: string; range: DateRange } | null,
  options: { minGapMs?: number; firstOnly?: boolean }
): Promise<Refreshed<NumbersSync>> {
  const result = await refreshSaved<NumbersSync>(
    numbersRef(account),
    (saved) =>
      askMeta(account, async () => {
        const [numbers] = await all([
          readNewest(account, token, saved),
          syncAccountStructure(account, token).then(({ error }) => {
            if (error) throw error;
          }),
          // It has a row and a reason of its own; without it only the reach is missing.
          period
            ? refreshSaved<MetaPeriodAnswer>(
                metaRef(account, 'period', period.key),
                () => askMeta(account, () => readPeriod(account, token, period.range)),
                { opened: true }
              )
            : Promise.resolve(),
        ]);
        return numbers;
      }),
    { ...options, opened: true }
  );
  if (result.ran && !result.error) await noteNumbersRead(account);
  return result;
}
