import { ApiError } from '@/shared/lib/fetcher';
import type { SavedInfo } from '../types/ads';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long a page waits before it looks again at numbers that are being read. */
export const LOOK_AGAIN_MS = 5_000;
/** Two minutes: after that the person decides. */
const LOOK_AGAIN_TIMES = 24;

/** "just now", "12 min ago", "3 h ago", "2 days ago". */
export function updatedAgo(readAt: string | Date, now = Date.now()): string {
  const age = now - new Date(readAt).getTime();
  if (age < MINUTE) return 'just now';
  if (age < HOUR) return `${Math.floor(age / MINUTE)} min ago`;
  if (age < DAY) return `${Math.floor(age / HOUR)} h ago`;
  const days = Math.floor(age / DAY);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** For a client: said only when the numbers are more than 24 hours old, with the exact time. */
export function oldNumbersText(
  source: string,
  readAt: string | null,
  timeZone: string,
  now = Date.now()
): string | null {
  if (!readAt || now - new Date(readAt).getTime() <= DAY) return null;
  const when = new Date(readAt).toLocaleString('en-IN', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${source} numbers are from ${when}.`;
}

/** The same read, but asked from Meta or Google now (the server does so once in 5 minutes). */
export const freshUrl = (url: string) => `${url}${url.includes('?') ? '&' : '?'}fresh=1`;

/** For SWR: look again only while the server says it is reading. */
export const refreshInterval = (data: SavedInfo | undefined) =>
  data?.refreshing ? LOOK_AGAIN_MS : 0;

/**
 * When to look again by itself after an error, or null. 429: somebody is reading the same thing, or
 * the API said to wait. 504 or no answer at all: a long first read goes on at the server. Looking
 * again then asks our database only. Any other error can cost another call of the API, so that is
 * left to the person.
 */
export function retryAfter(error: unknown, tries: number): number | null {
  const again =
    error instanceof ApiError
      ? error.status === 429 || error.status === 504
      : error instanceof TypeError;
  return again && tries <= LOOK_AGAIN_TIMES ? LOOK_AGAIN_MS : null;
}
