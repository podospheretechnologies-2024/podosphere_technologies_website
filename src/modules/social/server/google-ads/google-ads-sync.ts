import 'server-only';
import { after } from 'next/server';
import { dayLabel } from '@/shared/lib/day-label';
import { todayIn } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { GoogleAdsWriteKind } from '../../types/google-ads';
import {
  forgetSaved,
  readSaved,
  refreshSaved,
  savedOrLoad,
  type SavedAnswer,
  type SavedRef,
} from '../saved-answers/saved-answer';
import {
  num,
  readForSaving,
  type GaqlRow,
  type GoogleAdsAccountRow,
  type GoogleAdsRun,
  type GoogleReadOptions,
} from './google-ads-client';

/*
 * Google Ads in our database: numbers per day and the list of campaigns, ad groups and ads. A read is
 * three calls for the numbers, whatever the number of days, and three for the list.
 */

/** The longest period of the page, and one day more: the workspace can be in another time zone. */
const ALL_DAYS = 91;
const MONTH_DAYS = 30;
/** Google keeps numbers per day for 37 months. */
const KEPT_MONTHS = 37;
/** Older days that somebody opens are read in pieces of this length. */
const PIECE_DAYS = 180;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A little less than 6 hours and 7 days, so that a job which starts a second early still does it. */
const LIST_EVERY_MS = 5.5 * HOUR;
const ALL_EVERY_MS = 7 * DAY - HOUR;
/** Google needs up to three hours to finish the numbers of a day. */
const DAY_IS_COMPLETE_MS = 3 * HOUR;
const ROWS_PER_INSERT = 1_000;
const RETRY_AFTER_MS = 5 * 60_000;

const LEVELS = ['campaign', 'ad_group', 'ad'] as const satisfies GoogleAdsWriteKind[];
type Level = (typeof LEVELS)[number];

/** What is saved of an account (kind "sync", key "numbers"). */
export interface GoogleNumbers {
  /** First day (YYYY-MM-DD) from which nothing is missing. */
  from: string;
  /** Last read of at least 30 and of 90 days: conversions are booked on the day of the click. */
  longAt: string | null;
  fullAt: string | null;
  entitiesAt: string | null;
  /** Start of the last whole list. What was not in it is gone from Google. */
  listedAt: Partial<Record<Level, string>>;
}

type AccountRef = Pick<GoogleAdsAccountRow, 'id' | 'organizationId'>;

export const numbersRef = ({ id, organizationId }: AccountRef): SavedRef => ({
  organizationId,
  provider: 'google_ads',
  accountId: id,
  kind: 'sync',
  key: 'numbers',
});

/** Days before the saved ones. A row of its own, so that `readAt` keeps meaning the newest days. */
const olderRef = (row: AccountRef): SavedRef => ({ ...numbersRef(row), key: 'older' });

export const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);
const shiftDay = (day: string, days: number) => toDay(new Date(+toDate(day) + days * DAY));
const earliest = (...days: string[]) => days.reduce((a, b) => (a < b ? a : b));
const latest = (a: string, b: string) => (a > b ? a : b);

/** The first day that Google can still give. */
export function firstKeptDay(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  return toDay(new Date(Date.UTC(y, m - 1 - KEPT_MONTHS, d + 1)));
}

const olderThan = (iso: string | null, ms: number, now: Date) =>
  !iso || +now - +new Date(iso) >= ms;

/** True once a day has ended in the account since `at`, and Google had time to finish it. */
export function dayEndedSince(at: Date | string | null, timeZone: string, now: Date): boolean {
  const day = (instant: Date) => todayIn(timeZone, new Date(+instant - DAY_IS_COMPLETE_MS));
  return !at || day(new Date(at)) < day(now);
}

/** The newest days that a read has to cover. */
function daysToRead(saved: GoogleNumbers | null, timeZone: string, now: Date): number {
  if (!saved || olderThan(saved.fullAt, ALL_EVERY_MS, now)) return ALL_DAYS;
  return dayEndedSince(saved.longAt, timeZone, now) ? MONTH_DAYS : 2;
}

/* ---------- numbers per day ---------- */

const DAILY =
  'segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value';
/** No filter on the status: the total of an account includes campaigns that were removed since. */
const DAILY_FROM: Record<Level, string> = {
  campaign: `SELECT campaign.id, ${DAILY} FROM campaign`,
  ad_group: `SELECT ad_group.id, ${DAILY} FROM ad_group`,
  ad: `SELECT ad_group.id, ad_group_ad.ad.id, ${DAILY} FROM ad_group_ad`,
};

/** An ad id is only unique inside its ad group. */
const idOf: Record<Level, (row: GaqlRow) => string | undefined> = {
  campaign: (row) => row.campaign?.id,
  ad_group: (row) => row.adGroup?.id,
  ad: (row) =>
    row.adGroup?.id && row.adGroupAd?.ad?.id
      ? `${row.adGroup.id}~${row.adGroupAd.ad.id}`
      : undefined,
};

async function readDays(
  run: GoogleAdsRun,
  accountId: string,
  since: string,
  until: string
): Promise<void> {
  const answers = await Promise.all(
    LEVELS.map((level) =>
      run(`${DAILY_FROM[level]} WHERE segments.date BETWEEN '${since}' AND '${until}'`)
    )
  );
  const fetchedAt = new Date();
  for (const [index, level] of LEVELS.entries()) {
    const data = answers[index].flatMap((row) => {
      const entityId = idOf[level](row);
      const date = row.segments?.date;
      if (!entityId || !date) return [];
      return {
        accountId,
        level,
        entityId: String(entityId),
        date: toDate(date),
        costMicros: BigInt(row.metrics?.costMicros ?? 0),
        impressions: BigInt(row.metrics?.impressions ?? 0),
        clicks: num(row.metrics?.clicks),
        conversions: num(row.metrics?.conversions).toFixed(6),
        conversionsValue: num(row.metrics?.conversionsValue).toFixed(6),
        fetchedAt,
      };
    });
    // Replaced as a whole: a row that Google no longer sends must not stay.
    await prisma.$transaction([
      prisma.socialGoogleAdsDaily.deleteMany({
        where: { accountId, level, date: { gte: toDate(since), lte: toDate(until) } },
      }),
      ...pieces(data).map((part) => prisma.socialGoogleAdsDaily.createMany({ data: part })),
    ]);
  }
}

function pieces<T>(rows: T[]): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    parts.push(rows.slice(i, i + ROWS_PER_INSERT));
  }
  return parts;
}

/* ---------- campaigns, ad groups and ads ---------- */

/** The names of the parents are kept here too: a removed parent has no row of its own. */
export type GoogleEntityDetails = {
  campaignName?: string;
  adGroupName?: string;
  headline?: string;
  descriptions?: string[];
};
const DETAIL_KEYS = ['campaignName', 'adGroupName', 'headline', 'descriptions'];

const LIST: Record<Level, string> = {
  campaign:
    "SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, campaign_budget.explicitly_shared FROM campaign WHERE campaign.status != 'REMOVED'",
  ad_group:
    "SELECT ad_group.id, ad_group.name, ad_group.status, campaign.id, campaign.name FROM ad_group WHERE ad_group.status != 'REMOVED'",
  ad: "SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.status, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group.id, ad_group.name, campaign.id, campaign.name FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED'",
};

function toEntity(level: Level, row: GaqlRow) {
  const { campaign, campaignBudget: budget, adGroup, adGroupAd } = row;
  const base = {
    parentId: null as string | null,
    campaignId: campaign?.id ? String(campaign.id) : null,
    channelType: null as string | null,
    budgetMicros: null as bigint | null,
    sharedBudget: null as boolean | null,
    details: {} as GoogleEntityDetails,
  };
  if (level === 'campaign') {
    return {
      ...base,
      name: campaign?.name || '(unnamed)',
      status: campaign?.status ?? 'UNKNOWN',
      channelType: campaign?.advertisingChannelType ?? null,
      budgetMicros: budget?.amountMicros ? BigInt(budget.amountMicros) : null,
      sharedBudget: budget?.explicitlyShared ?? null,
    };
  }
  if (level === 'ad_group') {
    return {
      ...base,
      name: adGroup?.name || '(unnamed)',
      status: adGroup?.status ?? 'UNKNOWN',
      parentId: base.campaignId,
      details: { campaignName: campaign?.name },
    };
  }
  const search = adGroupAd?.ad?.responsiveSearchAd;
  const headline = search?.headlines?.[0]?.text;
  return {
    ...base,
    name: adGroupAd?.ad?.name || headline || `Ad ${adGroupAd?.ad?.id}`,
    status: adGroupAd?.status ?? 'UNKNOWN',
    parentId: adGroup?.id ? String(adGroup.id) : null,
    details: {
      campaignName: campaign?.name,
      adGroupName: adGroup?.name,
      headline,
      descriptions: (search?.descriptions ?? []).slice(0, 2).map((item) => item.text ?? ''),
    },
  };
}

type Entity = ReturnType<typeof toEntity>;

/** To see whether a saved row says the same. The database may give the keys of `details` back in another order. */
const fingerprint = ({
  details,
  budgetMicros,
  ...entity
}: Omit<Entity, 'details'> & { details: unknown }) =>
  JSON.stringify([
    entity.name,
    entity.status,
    entity.parentId,
    entity.campaignId,
    entity.channelType,
    entity.sharedBudget,
    budgetMicros === null ? null : String(budgetMicros),
    JSON.stringify(details ?? {}, DETAIL_KEYS),
  ]);

/**
 * Saves the list of one level. A row that was changed here after `startedAt` is newer than this list
 * and stays as it is.
 */
async function saveList(accountId: string, level: Level, rows: GaqlRow[], startedAt: Date) {
  const saved = new Map(
    (await prisma.socialGoogleAdsEntity.findMany({ where: { accountId, level } })).map((row) => [
      row.externalId,
      fingerprint(row),
    ])
  );
  const older = (externalId: string | { in: string[] }) => ({
    accountId,
    level,
    externalId,
    readAt: { lt: startedAt },
  });
  const added = [];
  const same: string[] = [];
  for (const row of rows) {
    const id = idOf[level](row);
    if (!id) continue;
    const externalId = String(id);
    const entity = toEntity(level, row);
    entity.name = entity.name.slice(0, 512);
    const before = saved.get(externalId);
    if (before === undefined) {
      added.push({ accountId, level, externalId, ...entity, readAt: startedAt });
    } else if (before === fingerprint(entity)) {
      same.push(externalId);
    } else {
      await prisma.socialGoogleAdsEntity.updateMany({
        where: older(externalId),
        data: { ...entity, readAt: startedAt },
      });
    }
  }
  for (const part of pieces(same)) {
    await prisma.socialGoogleAdsEntity.updateMany({
      where: older({ in: part }),
      data: { readAt: startedAt },
    });
  }
  for (const data of pieces(added)) {
    await prisma.socialGoogleAdsEntity.createMany({ data, skipDuplicates: true });
  }
}

/* ---------- one read ---------- */

/**
 * The read behind the row "numbers": the newest days, always back to the last good read, and the list
 * when `list` is set or the last one is older than 6 hours.
 */
export function readNumbers(
  row: GoogleAdsAccountRow,
  { list = false }: { list?: boolean } = {}
): Promise<GoogleNumbers> {
  return readForSaving(row, async (run) => {
    const startedAt = new Date();
    const { payload: saved, readAt } = await readSaved<GoogleNumbers>(numbersRef(row));
    const today = todayIn(row.timeZone, startedAt);
    const days = daysToRead(saved, row.timeZone, startedAt);
    const since = latest(
      firstKeptDay(today),
      earliest(
        shiftDay(today, 1 - days),
        // The day of the last read was not over, and the one before it maybe not complete.
        readAt ? shiftDay(todayIn(row.timeZone, readAt), -1) : today
      )
    );
    const listNow = list || !saved || olderThan(saved.entitiesAt, LIST_EVERY_MS, startedAt);
    const [lists] = await Promise.all([
      listNow ? Promise.all(LEVELS.map((level) => run(LIST[level]))) : null,
      readDays(run, row.id, since, today),
    ]);
    for (const [index, level] of LEVELS.entries()) {
      if (lists) await saveList(row.id, level, lists[index], startedAt);
    }

    const at = startedAt.toISOString();
    const listedAt = lists
      ? Object.fromEntries(LEVELS.map((level) => [level, at]))
      : (saved?.listedAt ?? {});
    // Read again: older days may have been added in the meantime.
    const from = (await readSaved<GoogleNumbers>(numbersRef(row))).payload?.from ?? since;
    return {
      from: earliest(from, since),
      longAt: days >= MONTH_DAYS ? at : (saved?.longAt ?? null),
      fullAt: days >= ALL_DAYS ? at : (saved?.fullAt ?? null),
      entitiesAt: lists ? at : (saved?.entitiesAt ?? null),
      listedAt,
    };
  });
}

/** False for an account without a cost in the last 7 saved days. */
export async function hasRecentSpend(accountId: string, timeZone: string): Promise<boolean> {
  const since = toDate(shiftDay(todayIn(timeZone), -7));
  const spent = await prisma.socialGoogleAdsDaily.findFirst({
    where: { accountId, level: 'campaign', date: { gte: since }, costMicros: { gt: 0 } },
    select: { id: true },
  });
  return spent !== null;
}

const queues = new Map<string, Promise<unknown>>();

/**
 * One after the other for one account. A report opens several periods at once: the second must wait
 * for the read of the first, and not be told that Google is busy.
 */
export async function inTurn<T>(accountId: string, work: () => Promise<T>): Promise<T> {
  const mine = (queues.get(accountId) ?? Promise.resolve()).then(work, work);
  queues.set(accountId, mine);
  try {
    return await mine;
  } finally {
    if (queues.get(accountId) === mine) queues.delete(accountId);
  }
}

/** After the response of a page; right away in the worker, which has none. */
function inBackground(run: () => Promise<void>): void {
  try {
    after(run);
  } catch {
    run().catch((error) => console.error('[google-ads] background read', error));
  }
}

/**
 * True when the last try failed for another reason than a limit, for example because Google refused,
 * and nobody signed in or synced the accounts after it.
 */
export async function wasRefused(
  { provider, accountId, kind, key = '' }: SavedRef,
  { lastSyncedAt }: { lastSyncedAt: Date | null }
): Promise<boolean> {
  const row = await prisma.socialSavedAnswer.findUnique({
    where: { provider_accountId_kind_key: { provider, accountId, kind, key } },
    select: { lastError: true, attemptAt: true, blockedUntil: true },
  });
  if (!row?.lastError || !row.attemptAt) return false;
  // A limit always ends after the try that ran into it.
  return ![row.blockedUntil, lastSyncedAt].some((at) => at && at > row.attemptAt!);
}

/**
 * `savedOrLoad` for Google, where a refused call counts as well: what was never read is not asked
 * again within 5 minutes of a refusal. A background read takes its turn, so that somebody who waits
 * for new numbers gets the ones of that read.
 */
export async function savedOrAsk<T>(
  row: GoogleAdsAccountRow,
  ref: SavedRef,
  load: () => Promise<T>,
  { fresh, later = inBackground }: GoogleReadOptions
) {
  const { payload, error, attemptAt, busy } = await readSaved<T>(ref);
  if (payload === null && error && !busy && +attemptAt! > Date.now() - RETRY_AFTER_MS) {
    if (await wasRefused(ref, row.connection)) throw new HttpError(502, error);
  }
  return savedOrLoad<T>(ref, load, {
    source: 'Google',
    fresh,
    later: (run) => later(() => inTurn(row.id, run)),
  });
}

/** One account for the job: never throws because of Google, the reason is saved with the account. */
export const syncGoogleAccount = (row: GoogleAdsAccountRow) =>
  refreshSaved<GoogleNumbers>(numbersRef(row), () => readNumbers(row));

/**
 * Reads the days between `since` and the saved ones, newest first, and gives the first day that is
 * saved after that, with the reason when it is still later than `since`.
 */
export async function readOlderDays(
  row: GoogleAdsAccountRow,
  since: string,
  savedFrom: string
): Promise<{ from: string; problem: string | null }> {
  const first = firstKeptDay(todayIn(row.timeZone));
  const wanted = latest(since, first);
  if (since >= savedFrom) return { from: savedFrom, problem: null };
  const keptOnly = since < first ? 'Google keeps numbers per day for 37 months.' : null;
  if (wanted >= savedFrom) return { from: savedFrom, problem: keptOnly };

  return inTurn(row.id, async () => {
    let from = (await readSaved<GoogleNumbers>(numbersRef(row))).payload?.from ?? savedFrom;
    if (from <= wanted) return { from, problem: keptOnly };
    const before = await readSaved<unknown>(olderRef(row));
    const { answer, skipped } = await refreshSaved(
      olderRef(row),
      () =>
        readForSaving(row, async (run) => {
          while (wanted < from) {
            const until = shiftDay(from, -1);
            // A longer piece costs the same three calls.
            const start = latest(first, shiftDay(until, 1 - PIECE_DAYS));
            await readDays(run, row.id, start, until);
            await moveFrom(row, start);
            from = start;
          }
          return { from };
        }),
      { minGapMs: before.error ? RETRY_AFTER_MS : 0 }
    );
    return { from, problem: from <= wanted ? keptOnly : whyNot(answer, skipped === 'busy') };
  });
}

function whyNot(answer: SavedAnswer<unknown>, busy: boolean): string | null {
  if (busy) return 'The days before that are being read now.';
  return answer.blockedUntil ? 'The limit of Google Ads is reached.' : answer.error;
}

async function moveFrom(row: AccountRef, from: string): Promise<void> {
  const { payload } = await readSaved<GoogleNumbers>(numbersRef(row));
  if (!payload || payload.from <= from) return;
  const { provider, accountId, kind, key } = numbersRef(row);
  await prisma.socialSavedAnswer.updateMany({
    where: { provider, accountId, kind, key },
    data: { payload: { ...payload, from } },
  });
}

/* ---------- changes and accounts that go ---------- */

/** After a change that Google accepted: the page shows it at once, and an older read does not undo it. */
export async function googleEntityChanged(
  accountId: string,
  level: Level,
  externalId: string,
  change: { status?: 'ENABLED' | 'PAUSED'; budgetMicros?: bigint }
): Promise<void> {
  await prisma.socialGoogleAdsEntity.updateMany({
    where: { accountId, level, externalId },
    data: { ...change, readAt: new Date() },
  });
}

/** Before accounts are deleted. The numbers per day and the lists go with the account itself. */
export async function forgetGoogleAccounts(
  where: NonNullable<Parameters<typeof prisma.socialGoogleAdsAccount.findMany>[0]>['where']
): Promise<void> {
  const gone = await prisma.socialGoogleAdsAccount.findMany({ where, select: { id: true } });
  await forgetSaved(
    'google_ads',
    gone.map(({ id }) => id)
  );
}

export const savedOnlyFrom = (day: string) =>
  `Google Ads numbers are saved from ${dayLabel(day)} only.`;
