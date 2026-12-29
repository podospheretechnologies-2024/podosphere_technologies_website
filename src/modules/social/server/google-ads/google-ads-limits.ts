import 'server-only';
import { todayIn, zonedMidnight } from '@/shared/lib/metric-window';
import { redis } from '@/shared/lib/redis';

/*
 * How much of Google's daily allowance is used. It counts for our whole Google Cloud project, so for
 * every workspace together. Redis only helps here: without it Google itself still says stop.
 */

/** Explorer access, see docs/GOOGLE_ADS_SETUP.md. A refused call counts as well. */
export const GOOGLE_ADS_DAILY_OPS = 2880;
/** The jobs stop here, so what people open and change still works. */
export const GOOGLE_ADS_BACKGROUND_OPS = Math.floor(GOOGLE_ADS_DAILY_OPS * 0.8);

const GOOGLE_DAY = 'America/Los_Angeles';
const STOP_KEY = 'gads:stop';
/** For a limit that Google Ads calls temporary, when it does not say how long. */
const SHORT_WAIT_MS = 2 * 60_000;
/** For a "too many requests" without a reason of Google Ads: that is not the limit of the day. */
const UNKNOWN_WAIT_MS = 15 * 60_000;
const LEADS_GAP_SECONDS = 60;
const REDIS_WAIT_MS = 1_000;

const opsKey = (now = new Date()) => `gads:ops:${todayIn(GOOGLE_DAY, now)}`;

/** A page must not wait for a Redis that is down. */
async function quick<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(otherwise), REDIS_WAIT_MS);
      }),
    ]);
  } catch {
    return otherwise;
  } finally {
    clearTimeout(timer);
  }
}

/** Never throws, so the caller does not have to wait for it. */
export async function countOperation(): Promise<void> {
  try {
    const key = opsKey();
    await redis.incr(key);
    await redis.expire(key, 172_800);
  } catch {
    // Without Redis there is no count.
  }
}

export const operationsToday = () => quick(async () => Number((await redis.get(opsKey())) ?? 0), 0);

/** Google said to stop until this moment; null when it can be asked. */
export async function googleAdsStop(now = new Date()): Promise<Date | null> {
  const value = await quick(() => redis.get(STOP_KEY), null);
  const until = value ? new Date(value) : null;
  return until && until > now ? until : null;
}

export async function stopGoogleAds(until: Date): Promise<void> {
  const ms = Math.max(1_000, +until - Date.now());
  await quick(() => redis.set(STOP_KEY, until.toISOString(), 'PX', ms), null);
}

/**
 * Form answers are not saved, so nothing else says when they were read. True when that was less than
 * a minute ago for this account; never true without Redis.
 */
export const leadsReadLately = async (accountId: string) =>
  (await quick(
    () => redis.set(`gads:leads:${accountId}`, '1', 'EX', LEADS_GAP_SECONDS, 'NX'),
    'OK'
  )) === null;

/** True when the jobs have to leave the rest of the day to people. */
export async function backgroundMustStop(): Promise<boolean> {
  return (await operationsToday()) >= GOOGLE_ADS_BACKGROUND_OPS || (await googleAdsStop()) !== null;
}

export interface GoogleErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: {
      /** Of google.rpc.RetryInfo. */
      retryDelay?: string;
      errors?: {
        message?: string;
        errorCode?: { quotaError?: string };
        details?: { quotaErrorDetails?: { rateScope?: string; retryDelay?: string } };
      }[];
    }[];
  };
}

/** How long to wait after this error; null when it is not about a limit. */
export function quotaWait(
  httpStatus: number,
  body: GoogleErrorBody | null | undefined,
  now = new Date()
): { until: Date; everyAccount: boolean } | null {
  const details = body?.error?.details ?? [];
  const errors = details.flatMap((detail) => detail.errors ?? []);
  const quota = errors.map((error) => error.errorCode?.quotaError).find(Boolean);
  const reached =
    httpStatus === 429 ||
    body?.error?.status === 'RESOURCE_EXHAUSTED' ||
    quota?.endsWith('_EXHAUSTED');
  if (!reached) return null;

  const limits = errors.map((error) => error.details?.quotaErrorDetails);
  const delay = [...limits, ...details].map((item) => parseFloat(item?.retryDelay ?? ''));
  const seconds = delay.find((value) => value > 0);
  const nextDay = () => {
    const [y, m, d] = todayIn(GOOGLE_DAY, now).split('-').map(Number);
    return zonedMidnight(y, m, d + 1, GOOGLE_DAY);
  };
  return {
    until: seconds
      ? new Date(+now + seconds * 1_000)
      : quota === 'RESOURCE_EXHAUSTED'
        ? nextDay()
        : new Date(+now + (quota ? SHORT_WAIT_MS : UNKNOWN_WAIT_MS)),
    everyAccount: !limits.some((limit) => limit?.rateScope === 'ACCOUNT'),
  };
}
