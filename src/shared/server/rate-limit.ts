import 'server-only';
import { createHash } from 'node:crypto';
import { redis } from '@/shared/lib/redis';
import { HttpError } from './http-error';

const RATE_LIMIT = 10;
/** A whole office shares one address, so the limit per IP is wider than the one per email. */
const LOGIN_IP_LIMIT = 50;
const RATE_WINDOW_SECONDS = 15 * 60;
/** While Redis is unreachable its client keeps commands waiting; nobody should wait with them. */
const REDIS_TIMEOUT_MS = 1000;

// Scripts, so a counter never exists without its expiry.
const COUNT_SCRIPT = `local used = redis.call('INCR', KEYS[1])
if used == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return used`;
const RELEASE_SCRIPT = `if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('DECR', KEYS[1]) end
return 0`;

async function withTimeout<T>(command: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis did not answer in time')), REDIS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([command, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Email part of a rate limit key: the address itself is never stored. */
export function emailRateKey(email: string): string {
  return `email:${createHash('sha256').update(email).digest('hex').slice(0, 32)}`;
}

/** Counts one attempt for `key` and throws 429 after `limit` attempts in 15 minutes. */
export function assertRateLimit(key: string, message: string, limit = RATE_LIMIT): Promise<void> {
  return assertRateLimitOf(key, limit, RATE_WINDOW_SECONDS, message);
}

/** Counts one attempt for `key` and throws 429 after `limit` attempts in `windowSeconds`. */
export async function assertRateLimitOf(
  key: string,
  limit: number,
  windowSeconds: number,
  message: string
): Promise<void> {
  try {
    const used = await withTimeout(redis.eval(COUNT_SCRIPT, 1, key, windowSeconds));
    if (Number(used) > limit) {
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
    await withTimeout(redis.eval(RELEASE_SCRIPT, 1, key));
  } catch (error) {
    console.error('[rate-limit] unavailable', error);
  }
}

/**
 * Wrong-password limit of a login form: 10 per email and 50 per IP in 15 minutes.
 * Call `release` once the password was right, so correct logins do not count.
 */
export async function countLoginAttempt(
  form: 'team-login' | 'portal-login',
  email: string,
  ip: string | null
): Promise<{ release: () => Promise<void> }> {
  const message = 'Too many login attempts. Try again in a few minutes.';
  const emailKey = `${form}:${emailRateKey(email)}`;
  const ipKey = ip ? `${form}:ip:${ip}` : null;
  await Promise.all([
    assertRateLimit(emailKey, message),
    ipKey ? assertRateLimit(ipKey, message, LOGIN_IP_LIMIT) : null,
  ]);
  return {
    release: async () => {
      await Promise.all([emailKey, ipKey].map((key) => (key ? releaseRateLimit(key) : null)));
    },
  };
}
