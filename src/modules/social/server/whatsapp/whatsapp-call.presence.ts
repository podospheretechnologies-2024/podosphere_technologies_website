import 'server-only';
import { redis } from '@/shared/lib/redis';

/*
 * Who has a page of the workspace open now. Every open page asks for ringing calls every few
 * seconds, so that is the sign.
 */

/** A page in the background asks every 5 seconds, and one answer may get lost. */
const HERE_SECONDS = 20;
/** The caller hears it ring meanwhile, so a Redis that is down is not waited for. */
const REDIS_WAIT_MS = 300;

const keyOf = (userId: string) => `calls:seen:${userId}`;

async function quick<T>(work: Promise<T>, otherwise: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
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

/** Not waited for: a page that asks for its calls needs them now. */
export function markHere(userId: string): void {
  redis.set(keyOf(userId), '1', 'EX', HERE_SECONDS).catch(() => undefined);
}

/** False when nobody knows, so that the others hear the call at once too. */
export async function isHere(userId: string): Promise<boolean> {
  return (await quick(redis.get(keyOf(userId)), null)) !== null;
}
