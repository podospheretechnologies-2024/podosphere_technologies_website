import 'server-only';
import { createHash } from 'node:crypto';
import { redis } from '@/shared/lib/redis';
import { HttpError } from './http-error';

const RATE_LIMIT = 10;
const RATE_WINDOW_SECONDS = 15 * 60;

/** Email part of a rate limit key: the address itself is never stored. */
export function emailRateKey(email: string): string {
  return `email:${createHash('sha256').update(email).digest('hex').slice(0, 32)}`;
}

/** Counts one attempt for `key` and throws 429 after 10 attempts in 15 minutes. */
export async function assertRateLimit(key: string, message: string): Promise<void> {
  try {
    const used = await redis.incr(key);
    if (used === 1) {
      await redis.expire(key, RATE_WINDOW_SECONDS);
    }
    if (used > RATE_LIMIT) {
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
