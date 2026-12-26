import 'server-only';
import { createHash } from 'node:crypto';
import { redis } from '@/shared/lib/redis';
import { HttpError } from './http-error';

const RATE_LIMIT = 10;
const RATE_WINDOW_SECONDS = 15 * 60;
/** While Redis is away its client retries for many seconds: do not keep a person waiting for that. */
const REDIS_WAIT_MS = 500;

/** Email part of a rate limit key: the address itself is never stored. */
export function emailRateKey(email: string): string {
  return `email:${createHash('sha256').update(email).digest('hex').slice(0, 32)}`;
}

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Redis did not answer in time')), REDIS_WAIT_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** One step for the caller: a count that is stored late still gets its end, or it would last forever. */
async function countAttempt(key: string, windowSeconds: number): Promise<number> {
  const used = await redis.incr(key);
  if (used === 1) {
    await redis.expire(key, windowSeconds);
  }
  return used;
}

/** Counts one attempt for `key` and throws 429 after 10 attempts in 15 minutes. */
export function assertRateLimit(key: string, message: string): Promise<void> {
  return assertRateLimitOf(key, RATE_LIMIT, RATE_WINDOW_SECONDS, message);
}

/** Counts one attempt for `key` and throws 429 after `limit` attempts in `windowSeconds`. */
export async function assertRateLimitOf(
  key: string,
  limit: number,
  windowSeconds: number,
  message: string
): Promise<void> {
  try {
    const used = await inTime(countAttempt(key, windowSeconds));
    if (used > limit) {
      throw new HttpError(429, message);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // Redis down must not lock everyone out: allow the attempt, but log so ops can notice.
    console.error('[rate-limit] unavailable', error);
  }
}

/** Takes back one counted attempt, for limits that only count failures. */
export async function releaseRateLimit(key: string): Promise<void> {
  try {
    await redis.decr(key);
  } catch (error) {
    console.error('[rate-limit] unavailable', error);
  }
}
