import 'server-only';
import { after } from 'next/server';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { SavedInfo } from '../../types/ads';
import { StoppedError } from './stop';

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
  /** The last try ended in a limit of the API, also when that is over by now. */
  limited: boolean;
  /** Somebody is asking the API for it right now. */
  busy: boolean;
  /** When it was asked for the first time; null = never. */
  firstTryAt: Date | null;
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
/** How often a page looks whether the other reader is done, see `waitMs`. */
const WAIT_STEP_MS = 500;
const TOO_LARGE = 'The answer is too large to save.';
const READ_FAILED = 'The read failed.';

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
    // A limit always ends after the try that ran into it.
    limited: Boolean(row?.blockedUntil && row.attemptAt && row.blockedUntil > row.attemptAt),
    busy: Boolean(row?.lockedUntil && row.lockedUntil > now),
    firstTryAt: row?.createdAt ?? null,
  };
}

/**
 * The last try failed a moment ago. What was never read is not asked again on every open then: that
 * would only cost calls. Not after a limit, which has a time of its own, nor after a new sign-in.
 */
export function failedLately(
  answer: SavedAnswer<unknown>,
  signedInAt: Date | null = null
): answer is SavedAnswer<unknown> & { error: string } {
  const { error, attemptAt, limited, busy } = answer;
  // An answer that is only too large to save can be shown, so that is asked for.
  if (!error || error === TOO_LARGE || !attemptAt || limited || busy) return false;
  return Date.now() - +attemptAt < RETRY_AFTER_MS && !(signedInAt && signedInAt > attemptAt);
}

/** What a person may read of a failure: no code or database text, and never a token. */
function reasonOf(error: unknown): string {
  const ours =
    !(error instanceof Error) ||
    /^(Type|Range|Syntax|Reference)Error$/.test(error.name) ||
    error.name.startsWith('PrismaClient');
  const text = ours ? '' : error.message.trim();
  return (text || READ_FAILED)
    .replace(/((?:access|refresh|developer|auth)[_-]?token["']?\s*[=:]\s*["']?)[^\s&"',]+/gi, '$1…')
    .replace(/\b(?:EAA[A-Za-z0-9]{16,}|ya29\.[\w-]+)|(Bearer\s+)\S+/g, '$1…')
    .slice(0, 500);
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
 * `firstOnly`: skip when somebody saved an answer in the meantime.
 */
export async function refreshSaved<T>(
  ref: SavedRef,
  load: (saved: T | null) => Promise<T>,
  options: { minGapMs?: number; lockMs?: number; opened?: boolean; firstOnly?: boolean } = {}
): Promise<{ answer: SavedAnswer<T>; ran: boolean; skipped: SkipReason | null; error: unknown }> {
  const { minGapMs = 0, lockMs = LOCK_MS, opened = false, firstOnly = false } = options;
  const { organizationId, provider, accountId, kind, key = '' } = ref;
  const row = { provider, accountId, kind, key };
  await prisma.socialSavedAnswer.createMany({
    data: [{ organizationId, ...row, openedAt: opened ? new Date() : null }],
    skipDuplicates: true,
  });
  const now = new Date();
  // Also the name of this claim: no two claims of a row end at the same moment.
  const lockedUntil = new Date(+now + lockMs);
  const claimed = await prisma.socialSavedAnswer.updateMany({
    where: {
      ...row,
      AND: [
        { OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] },
        { OR: [{ blockedUntil: null }, { blockedUntil: { lte: now } }] },
        ...(minGapMs > 0
          ? [{ OR: [{ attemptAt: null }, { attemptAt: { lte: new Date(+now - minGapMs) } }] }]
          : []),
        ...(firstOnly ? [{ readAt: null }] : []),
      ],
    },
    data: { lockedUntil, attemptAt: now, ...(opened ? { openedAt: now } : {}) },
  });
  if (claimed.count === 0) {
    const answer = toAnswer<T>(await findRow(ref));
    const skipped = answer.busy ? 'busy' : answer.blockedUntil ? 'blocked' : 'cooldown';
    return { answer, ran: false, skipped, error: null };
  }

  /** Writes only while the claim is ours: after a lost lock the newer read has the word. */
  const finish = (data: Prisma.SocialSavedAnswerUpdateManyMutationInput) =>
    prisma.socialSavedAnswer.updateMany({
      where: { ...row, lockedUntil },
      data: { ...data, lockedUntil: null },
    });

  let failure: unknown = null;
  let loaded: T | null = null;
  try {
    const before = await findRow(ref);
    const text = JSON.stringify((await load((before?.payload ?? null) as T | null)) ?? null);
    // Null is how "never read" is saved.
    if (text === 'null') throw new Error('The answer was empty.');
    loaded = JSON.parse(text) as T;
    if (Buffer.byteLength(text) > MAX_PAYLOAD_BYTES) throw new Error(TOO_LARGE);
    await finish({
      payload: loaded as Prisma.InputJsonValue,
      readAt: now,
      blockedUntil: null,
      lastError: null,
    });
  } catch (error) {
    failure = error;
    if (error instanceof StoppedError) {
      // As if it had not begun: the next worker reads it at once.
      await finish({ attemptAt: null });
      return { answer: toAnswer<T>(await findRow(ref)), ran: true, skipped: null, error };
    }
    if (reasonOf(error) === READ_FAILED) console.error(`[saved-answer] ${provider} ${kind}`, error);
    await finish({
      lastError: reasonOf(error),
      ...(error instanceof WaitUntilError ? { blockedUntil: error.until } : {}),
    });
  }
  const answer = toAnswer<T>(await findRow(ref));
  // Read but not saved (too large, account disconnected meanwhile): whoever waits still gets it.
  if (loaded !== null && (!answer.readAt || answer.readAt < now)) {
    return {
      answer: { ...answer, payload: loaded, readAt: now, error: null },
      ran: true,
      skipped: null,
      error: failure,
    };
  }
  return { answer, ran: true, skipped: null, error: failure };
}

/**
 * For a page. Never read: waits for the API. Older than `maxAgeMs`: gives the saved answer and reads
 * after the response. `fresh`: reads now, unless that was done in the last 5 minutes. Throws the
 * API's own error only when there is nothing saved to show, for 5 minutes without asking again.
 * `waitMs`: with nothing saved while somebody else is asking, it waits this long for that answer and
 * then asks the API itself.
 */
export async function savedOrLoad<T>(
  ref: SavedRef,
  load: () => Promise<T>,
  options: {
    source: 'Meta' | 'Google';
    maxAgeMs?: number | null;
    fresh?: boolean;
    lockMs?: number;
    waitMs?: number;
    later?: (run: () => Promise<void>) => void;
    /** The last sign-in, where that is known: what failed before it is asked again. */
    signedInAt?: Date | null;
  }
): Promise<{ answer: SavedAnswer<T> & { payload: T }; info: SavedInfo }> {
  const { source, maxAgeMs = STALE_AFTER_MS, fresh = false, later = afterResponse } = options;
  const { lockMs, waitMs = 0 } = options;
  let answer = await readSaved<T>(ref, { opened: true });
  let skipped: SkipReason | null = null;
  let refreshing = answer.busy;

  if (answer.payload === null && failedLately(answer, options.signedInAt)) {
    throw new HttpError(502, answer.error);
  }
  if (answer.payload === null || fresh) {
    const first = answer.payload === null;
    const read = () =>
      refreshSaved<T>(ref, load, {
        minGapMs: first ? 0 : REFRESH_COOLDOWN_MS,
        lockMs,
        opened: true,
        firstOnly: first,
      });
    let result = await read();
    if (first && waitMs > 0) {
      const until = Date.now() + waitMs;
      while (result.skipped === 'busy' && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
        // Gives the answer of the other one, or asks when that read failed.
        result = await read();
      }
      if (result.skipped === 'busy') {
        const live = { payload: await load(), readAt: new Date(), error: null, busy: false };
        result = { ...result, answer: { ...result.answer, ...live }, skipped: null };
      }
    }
    if (result.answer.payload === null) {
      if (result.error && !(result.error instanceof WaitUntilError)) throw result.error;
      const { busy, blockedUntil, error } = result.answer;
      throw new HttpError(
        429,
        busy || blockedUntil || !error ? waitText(source, result.answer) : error
      );
    }
    answer = result.answer;
    skipped = fresh ? result.skipped : null;
    refreshing = answer.busy;
  } else if (maxAgeMs !== null && isOld(answer, maxAgeMs) && !answer.busy && !answer.blockedUntil) {
    refreshing = true;
    later(async () => {
      await refreshSaved<T>(ref, load, { minGapMs: RETRY_AFTER_MS, lockMs });
    });
  }
  return {
    answer: answer as SavedAnswer<T> & { payload: T },
    info: savedInfo(answer, source, { skipped, refreshing }),
  };
}

/** After the response of a page; a worker or a script has none, so there it starts right away. */
function afterResponse(run: () => Promise<void>): void {
  try {
    after(run);
  } catch {
    run().catch((error) => console.error('[saved-answer] background read', error));
  }
}

function isOld(answer: SavedAnswer<unknown>, maxAgeMs: number): boolean {
  const now = Date.now();
  return (
    (!answer.readAt || now - +answer.readAt > maxAgeMs) &&
    (!answer.attemptAt || now - +answer.attemptAt > RETRY_AFTER_MS)
  );
}

/** "3 minutes", or "5 hours" from two hours on. */
function waitTime(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const [count, unit] = minutes < 120 ? [minutes, 'minute'] : [Math.ceil(minutes / 60), 'hour'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

function waitText(source: string, answer: SavedAnswer<unknown>): string {
  if (answer.blockedUntil) {
    return `The limit of ${source} is reached. It can be asked again in ${waitTime(+answer.blockedUntil - Date.now())}.`;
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
  } else {
    const left = answer.attemptAt ? +answer.attemptAt + REFRESH_COOLDOWN_MS - Date.now() : 0;
    const again =
      skipped === 'cooldown' ? `${source} can be asked again in ${waitTime(left)}.` : null;
    if (answer.error === TOO_LARGE && answer.payload !== null) {
      line = `The new answer of ${source} is too large to save. These are older numbers.`;
    } else if (answer.error) {
      line = `The last read from ${source} failed. These are the saved numbers. ${answer.error}`;
    } else if (again) {
      line = 'These are the newest numbers.';
    }
    if (line && again) line = `${line} ${again}`;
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
