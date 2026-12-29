import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { HttpError } from '@/shared/server/http-error';
import type { AdsChangeAction, AdsChangeLogItem, AdsCreatedObject } from '../../types/ads';

/*
 * What every change in an ad account needs, on Meta and on Google: a log row, one change at a time
 * for one object, and the budgets of the last 24 hours.
 */

/** Whose log it is. `id` is AdAccount.id for Meta and `google:<customer id>` for Google. */
export interface ChangeAccount {
  id: string;
  organizationId: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Longer than the calls of one change can hang. */
const LOCK_SECONDS = 15 * 60;
// Compare-and-delete in one step, so a slow change never releases the lock of the next one.
const RELEASE_LOCK = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`;
const LOG_ROWS = 100;

/**
 * The change may have reached the ad platform although no clear answer came back: never repeat it
 * blindly.
 */
export class UnsureError extends HttpError {
  constructor(what: string, platform = 'Meta') {
    super(502, `${platform} gave no clear answer. ${what}`);
  }
}

export const errorText = (error: unknown) =>
  (error instanceof HttpError ? error.message : 'Something went wrong').slice(0, 500);

export type LogPatch = Partial<{
  entityId: string;
  entityName: string;
  before: Prisma.InputJsonObject;
  after: Prisma.InputJsonObject;
  createdIds: AdsCreatedObject[];
  result: 'partial' | 'unsure';
  /** Said in the log also when the change went through. */
  error: string;
}>;

export interface ChangeEntry {
  action: AdsChangeAction;
  level: string;
  entityId: string;
  entityName?: string;
  after: Prisma.InputJsonObject;
}

export type ChangeRun<T> = (
  note: (patch: LogPatch) => void,
  /** Stores what was noted so far. Fails when the log can't be written: then change nothing. */
  keep: () => Promise<void>
) => Promise<T>;

/**
 * Runs one change with its log row. The row is there before the ad platform is asked: without a log
 * there is no change, and a crash in the middle leaves a row that says so.
 */
export async function logged<T>(
  account: ChangeAccount,
  userId: string,
  entry: ChangeEntry,
  run: ChangeRun<T>
): Promise<T> {
  const { id } = await prisma.adChangeLog.create({
    data: {
      ...entry,
      entityName: (entry.entityName ?? entry.entityId).slice(0, 512),
      before: {},
      organizationId: account.organizationId,
      adAccountId: account.id,
      userId,
      result: 'unsure',
      error: 'Not finished',
    },
    select: { id: true },
  });
  const patch: LogPatch = {};
  const noted = ({ createdIds, entityName, ...rest }: LogPatch) => ({
    ...rest,
    ...(entityName ? { entityName: entityName.slice(0, 512) } : {}),
    ...(createdIds?.length ? { createdIds: createdIds.map((item) => ({ ...item })) } : {}),
  });
  const keep = async () => {
    await prisma.adChangeLog.update({ where: { id }, data: noted(patch) });
  };
  const close = (result: string, error?: string) =>
    prisma.adChangeLog
      .update({ where: { id }, data: { result, error: error ?? null, ...noted(patch) } })
      // The change itself is done or refused by now; the answer must say that.
      .catch((failure) => console.error('[ads] could not finish the change log row', failure));
  try {
    const value = await run((next) => Object.assign(patch, next), keep);
    await close('ok');
    return value;
  } catch (error) {
    await close(error instanceof UnsureError ? 'unsure' : 'failed', errorText(error));
    throw error;
  }
}

export const busy = () =>
  new HttpError(503, 'Could not check for a double click. Try again in a moment.');

/** Runs one change at a time for this key, so two clicks can't both pass the same check. */
export async function withLock<T>(key: string, taken: string, run: () => Promise<T>): Promise<T> {
  const mine = randomUUID();
  const free = await redis.set(key, mine, 'EX', LOCK_SECONDS, 'NX').catch(() => {
    throw busy();
  });
  if (!free) throw new HttpError(409, taken);
  try {
    return await run();
  } finally {
    await redis.eval(RELEASE_LOCK, 1, key, mine).catch(() => undefined);
  }
}

/**
 * The lowest daily budget this object had at a change of the last 24 hours, if there was one. A copy
 * made in that time counts with the budget of its source, or copying would get around the limit.
 */
export async function lowestRecentBudget(
  account: ChangeAccount,
  entityId: string
): Promise<number | null> {
  const rows = await prisma.adChangeLog.findMany({
    where: {
      organizationId: account.organizationId,
      adAccountId: account.id,
      OR: [{ action: 'budget', entityId }, { action: 'duplicate' }],
      createdAt: { gte: new Date(Date.now() - DAY_MS) },
    },
    select: { action: true, before: true, createdIds: true },
  });
  const budgets = rows
    .map((row) =>
      row.action === 'budget'
        ? // What the platform answered at that moment, so refused changes count as well.
          (row.before as { dailyBudget?: unknown } | null)?.dailyBudget
        : (row.createdIds as AdsCreatedObject[] | null)?.find((made) => made.id === entityId)
            ?.dailyBudget
    )
    .filter((value): value is number => typeof value === 'number' && value > 0);
  return budgets.length ? Math.min(...budgets) : null;
}

/** The last changes made here, newest first. */
export async function listChanges(account: ChangeAccount): Promise<AdsChangeLogItem[]> {
  const rows = await prisma.adChangeLog.findMany({
    where: { organizationId: account.organizationId, adAccountId: account.id },
    orderBy: { createdAt: 'desc' },
    take: LOG_ROWS,
  });
  const users = await prisma.user.findMany({
    where: {
      id: { in: [...new Set(rows.map((row) => row.userId))] },
      organizationId: account.organizationId,
    },
    select: { id: true, name: true, email: true },
  });
  const names = new Map(users.map((user) => [user.id, user.name || user.email]));
  return rows.map((row) => ({
    id: row.id,
    action: row.action as AdsChangeLogItem['action'],
    level: row.level,
    entityId: row.entityId,
    entityName: row.entityName,
    before: row.before as Record<string, unknown>,
    after: row.after as Record<string, unknown>,
    created: (row.createdIds as AdsCreatedObject[] | null) ?? [],
    result: row.result as AdsChangeLogItem['result'],
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    userName: names.get(row.userId) ?? null,
  }));
}
