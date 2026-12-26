import { addLocalDays, fromLocal, localDayKey, toLocal } from '@/shared/lib/zoned-time';

/** A slot missed by less than this still goes out right away. */
const LATE_GRACE_MS = 15 * 60 * 1000;
export const LATE_APPROVAL_SEARCH_DAYS = 60;

export function isLateApproval(publishDate: Date, now: Date): boolean {
  return now.getTime() - publishDate.getTime() > LATE_GRACE_MS;
}

/**
 * New slot for a post approved after its time: same clock time, on the first day from tomorrow
 * with nothing else queued on its channels. Without this, approving a week of posts late would
 * publish them all at once.
 */
export function lateApprovalSlot(input: {
  publishDate: Date;
  now: Date;
  timeZone: string;
  /** Publish dates already queued on the same channels. */
  queued: readonly Date[];
}): Date {
  const { publishDate, now, timeZone, queued } = input;
  const clock = toLocal(publishDate, timeZone);
  const minuteOfDay = clock.hour * 60 + clock.minute;
  const today = toLocal(now, timeZone);
  const busyDays = new Set(queued.map((date) => localDayKey(toLocal(date, timeZone))));

  let offset = 1;
  while (
    offset < LATE_APPROVAL_SEARCH_DAYS &&
    busyDays.has(localDayKey(addLocalDays(today, offset)))
  ) {
    offset += 1;
  }
  return fromLocal(addLocalDays(today, offset), minuteOfDay, timeZone);
}
