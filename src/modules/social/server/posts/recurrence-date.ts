import type { SocialRecurrenceRule } from '@/generated/prisma/client';

const DAYS_PER_RULE = { DAILY: 1, WEEKLY: 7 } as const;

/** `from` moved forward by a number of days, weeks or months. */
export function addRecurrenceInterval(from: Date, rule: SocialRecurrenceRule, count = 1): Date {
  const next = new Date(from.getTime());
  if (rule !== 'MONTHLY') {
    next.setUTCDate(next.getUTCDate() + DAYS_PER_RULE[rule] * count);
    return next;
  }

  // 31 January + 1 month is the last day of February, not 3 March.
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + count);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

/** The first run after `from` that is at least `minIntervals` later and still ahead of `after`. */
export function nextRunDate(
  from: Date,
  rule: SocialRecurrenceRule,
  { after, minIntervals = 1 }: { after: Date; minIntervals?: number }
): Date {
  let count = minIntervals;
  let next = addRecurrenceInterval(from, rule, count);
  while (next <= after) {
    count += 1;
    next = addRecurrenceInterval(from, rule, count);
  }
  return next;
}
