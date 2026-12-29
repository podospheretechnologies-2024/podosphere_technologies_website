import 'server-only';
import { after } from 'next/server';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { SavedInfo } from '../../types/ads';

/*
 * Answers of outside APIs, kept in our database. A page reads the saved answer; the API is asked when
 * nothing was saved yet, when the answer is old (then after the page got it), or by Refresh. All
 * locking is one update on the row, so it also holds between two servers and without Redis.
 */

export type SavedProvider = 'meta_ads' | 'google_ads' | 'whatsapp' | 'meta_pages';

export interface SavedRef {
  organizationId: string;
  provider: SavedProvider;
  /** AdAccount.id or SocialGoogleAdsAccount.id, found through the client scope first. */
  accountId: string;
  kind: string;
  key?: string;
}

export interface SavedAnswer<T> {
  payload: T | null;
  readAt: Date | null;
  /** Why the last try failed; null after a good one. */
  error: string | null;
  attemptAt: Date | null;
  blockedUntil: Date | null;
  /** Somebody is asking the API for it right now. */
  busy: boolean;
}

export type SkipReason = 'busy' | 'cooldown' | 'blocked';

/** Refresh asks the API at most once in this time, per account and thing. */
export const REFRESH_COOLDOWN_MS = 5 * 60_000;
/** An older answer is still shown at once, and read again in the background. */
export const STALE_AFTER_MS = 24 * 60 * 60_000;
export const LOCK_MS = 10 * 60_000;
export const FORGET_AFTER_DAYS = 30;
export const MAX_PAYLOAD_BYTES = 1_000_000;
/** A failed background read is not tried again on every open. */
const RETRY_AFTER_MS = 5 * 60_000;

/** For a loader that hit a limit of the API: nothing is asked again before `until`. */
export class WaitUntilError extends Error {
  constructor(
    message: string,
    readonly until: Date
  ) {
    super(message);
  }
}

const whereOf = ({ provider, accountId, kind, key = '' }: SavedRef) => ({
  provider_accountId_kind_key: { provider, accountId, kind, key },
});

type Row = NonNullable<Awaited<ReturnType<typeof findRow>>>;

const findRow = (ref: SavedRef) => prisma.socialSavedAnswer.findUnique({ where: whereOf(ref) });

function toAnswer<T>(row: Row | null, now = new Date()): SavedAnswer<T> {
  return {
    payload: (row?.payload ?? null) as T | null,
    readAt: row?.readAt ?? null,
    error: row?.lastError ?? null,
    attemptAt: row?.attemptAt ?? null,
    blockedUntil: row?.blockedUntil && row.blockedUntil > now ? row.blockedUntil : null,
    busy: Boolean(row?.lockedUntil && row.lockedUntil > now),
  };
}

/** `opened`: a person looks at it, so it stays saved and the daily read keeps it fresh. */
export async function readSaved<T>(
  ref: SavedRef,
  options: { opened?: boolean } = {}
): Promise<SavedAnswer<T>> {
  const row = await findRow(ref);
  const hourAgo = new Date(Date.now() - 60 * 60_000);
  if (options.opened && row && (!row.openedAt || row.openedAt < hourAgo)) {
    await prisma.socialSavedAnswer.updateMany({
      where: { id: row.id },
      data: { openedAt: new Date() },
    });
  }
  return toAnswer<T>(row);
}

/**
 * Asks the API and saves the answer, one read at a time per row. A failed read never throws and never
 * touches the saved answer: it only leaves its reason. `minGapMs`: skip when the last try is newer.
 */
export async function refreshSaved<T>(
  ref: SavedRef,
  load: (saved: T | null) => Promise<T>,
  options: { minGapMs?: number; lockMs?: number; opened?: boolean } = {}
): Promise<{ answer: SavedAnswer<T>; ran: boolean; skipped: SkipReason | null; error: unknown }> {
  const { minGapMs = 0, lockMs = LOCK_MS } = options;
  const now = new Date();
  const { organizationId, provider, accountId, kind, key = '' } = ref;
  await prisma.socialSavedAnswer.createMany({
    data: [
      { organizationId, provider, accountId, kind, key, openedAt: options.opened ? now : null },
    ],
    skipDuplicates: true,
  });
  const claimed = await prisma.socialSavedAnswer.updateMany({
    where: {
      provider,
      accountId,
      kind,
      key,
      AND: [
        { OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] },
        { OR: [{ blockedUntil: null }, { blockedUntil: { lte: now } }] },
        ...(minGapMs > 0
          ? [{ OR: [{ attemptAt: null }, { attemptAt: { lte: new Date(+now - minGapMs) } }] }]
          : []),
      ],
    },
    data: { lockedUntil: new Date(+now + lockMs), attemptAt: now },
  });
  if (claimed.count === 0) {
    const answer = toAnswer<T>(await findRow(ref));
    const skipped = answer.busy ? 'busy' : answer.blockedUntil ? 'blocked' : 'cooldown';
    return { answer, ran: false, skipped, error: null };
  }

  let failure: unknown = null;
  try {
    const before = await findRow(ref);
    const payload = await load((before?.payload ?? null) as T | null);
    const size = Buffer.byteLength(JSON.stringify(payload ?? null));
    if (size > MAX_PAYLOAD_BYTES) throw new Error('The answer is too large to save.');
    await prisma.socialSavedAnswer.update({
      where: whereOf(ref),
      data: {
        payload: payload as Prisma.InputJsonValue,
        readAt: now,
        lockedUntil: null,
        blockedUntil: null,
        lastError: null,
      },
    });
  } catch (error) {
    failure = error;
    const message = error instanceof Error ? error.message : 'The read failed.';
    await prisma.socialSavedAnswer.updateMany({
      where: { provider, accountId, kind, key },
      data: {
        lockedUntil: null,
        lastError: message.slice(0, 500),
        ...(error instanceof WaitUntilError ? { blockedUntil: error.until } : {}),
      },
    });
  }
  return { answer: toAnswer<T>(await findRow(ref)), ran: true, skipped: null, error: failure };
}

/**
 * For a page. Never read: waits for the API. Older than `maxAgeMs`: gives the saved answer and reads
 * after the response. `fresh`: reads now, unless that was done in the last 5 minutes. Throws the
 * API's own error only when there is nothing saved to show.
 */
export async function savedOrLoad<T>(
  ref: SavedRef,
  load: () => Promise<T>,
  options: {
    source: 'Meta' | 'Google';
    maxAgeMs?: number | null;
    fresh?: boolean;
    later?: (run: () => Promise<void>) => void;
  }
): Promise<{ answer: SavedAnswer<T> & { payload: T }; info: SavedInfo }> {
  const { source, maxAgeMs = STALE_AFTER_MS, fresh = false, later = after } = options;
  let answer = await readSaved<T>(ref, { opened: true });
  let skipped: SkipReason | null = null;
  let refreshing = answer.busy;

  if (answer.payload === null || fresh) {
    const result = await refreshSaved<T>(ref, load, {
      minGapMs: fresh ? REFRESH_COOLDOWN_MS : 0,
      opened: true,
    });
    if (result.answer.payload === null) {
      if (result.error && !(result.error instanceof WaitUntilError)) throw result.error;
      throw new HttpError(429, waitText(source, result.answer));
    }
    answer = result.answer;
    skipped = result.skipped;
    refreshing = answer.busy;
  } else if (maxAgeMs !== null && isOld(answer, maxAgeMs) && !answer.busy && !answer.blockedUntil) {
    refreshing = true;
    later(async () => {
      await refreshSaved<T>(ref, load, { minGapMs: RETRY_AFTER_MS });
    });
  }
  return {
    answer: answer as SavedAnswer<T> & { payload: T },
    info: savedInfo(answer, source, { skipped, refreshing }),
  };
}

function isOld(answer: SavedAnswer<unknown>, maxAgeMs: number): boolean {
  const now = Date.now();
  return (
    (!answer.readAt || now - +answer.readAt > maxAgeMs) &&
    (!answer.attemptAt || now - +answer.attemptAt > RETRY_AFTER_MS)
  );
}

const minutes = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));
const inMinutes = (ms: number) => `${minutes(ms)} minute${minutes(ms) === 1 ? '' : 's'}`;

function waitText(source: string, answer: SavedAnswer<unknown>): string {
  if (answer.blockedUntil) {
    return `The limit of ${source} is reached. It can be asked again in ${inMinutes(+answer.blockedUntil - Date.now())}.`;
  }
  return `${source} is being asked right now. Look again in a minute.`;
}

/** What the page says about the age of the numbers. At most one plain line, `extra` after it. */
export function savedInfo(
  answer: SavedAnswer<unknown>,
  source: 'Meta' | 'Google',
  options: {
    skipped?: SkipReason | null;
    refreshing?: boolean;
    extra?: string | null;
  } = {}
): SavedInfo {
  const { skipped = null, refreshing = answer.busy, extra = null } = options;
  let line: string | null = null;
  if (answer.blockedUntil) {
    line = `${waitText(source, answer)} These are the saved numbers.`;
  } else if (answer.error && answer.payload !== null) {
    line = `${source} did not answer just now. These are the saved numbers. ${answer.error}`;
  } else if (skipped === 'cooldown' && answer.attemptAt) {
    const left = +answer.attemptAt + REFRESH_COOLDOWN_MS - Date.now();
    line = `These are the newest numbers. ${source} can be asked again in ${inMinutes(left)}.`;
  }
  return {
    readAt: answer.readAt?.toISOString() ?? null,
    refreshing,
    notice: [line, extra].filter(Boolean).join(' ') || null,
  };
}

/** For an account that is disconnected: its saved answers go. */
export async function forgetSaved(provider: SavedProvider, accountIds: string[]): Promise<void> {
  if (accountIds.length === 0) return;
  await prisma.socialSavedAnswer.deleteMany({ where: { provider, accountId: { in: accountIds } } });
}

/** Deletes answers nobody opened for 30 days. The "sync" rows stay: they say what is saved. */
export async function purgeSaved(now = new Date()): Promise<number> {
  const limit = new Date(+now - FORGET_AFTER_DAYS * 86_400_000);
  const { count } = await prisma.socialSavedAnswer.deleteMany({
    where: {
      kind: { not: 'sync' },
      OR: [{ openedAt: { lt: limit } }, { openedAt: null, createdAt: { lt: limit } }],
    },
  });
  return count;
}
