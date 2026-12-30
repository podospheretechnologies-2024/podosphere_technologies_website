import 'server-only';
import { redis } from '@/shared/lib/redis';

/*
 * Meta says once how a call of ours connects, and that can be before we know which call it is. Until
 * then it waits here, by Meta's id of the call.
 */

const HOLD_SECONDS = 120;
const keyOf = (metaCallId: string) => `calls:sdp:${metaCallId}`;

export async function holdSdp(metaCallId: string, sdp: string): Promise<void> {
  await redis.set(keyOf(metaCallId), sdp, 'EX', HOLD_SECONDS).catch(() => {
    console.error('[wa-call] how a call connects could not be kept, so it will have no sound');
  });
}

/** Null when nothing waits, or nobody knows. */
export async function takeSdp(metaCallId: string): Promise<string | null> {
  return await redis.getdel(keyOf(metaCallId)).catch(() => null);
}
