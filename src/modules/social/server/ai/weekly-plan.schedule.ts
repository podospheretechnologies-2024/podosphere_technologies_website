import { addLocalDays, fromLocal, toLocal, type LocalDate } from '@/shared/lib/zoned-time';

const DEFAULT_POST_MINUTE = 11 * 60;
/** Gap between two plan posts that would land on the same channel at the same time. */
const SAME_SLOT_GAP_MINUTES = 120;

export interface PlanWeek {
  /** Monday, in the workspace time zone. */
  monday: LocalDate;
  /** Monday 00:00 local, inclusive. */
  start: Date;
  /** The following Monday 00:00 local, exclusive. */
  end: Date;
  /** A plan for this week is made in the 7 days before it; older posts were moved into it. */
  plannedSince: Date;
}

export function planWeek(monday: LocalDate, timeZone: string): PlanWeek {
  return {
    monday,
    start: fromLocal(monday, 0, timeZone),
    end: fromLocal(addLocalDays(monday, 7), 0, timeZone),
    plannedSince: fromLocal(addLocalDays(monday, -7), 0, timeZone),
  };
}

/** The next Monday-to-Sunday week that has not started yet. */
export function nextPlanWeek(now: Date, timeZone: string): PlanWeek {
  const today = toLocal(now, timeZone);
  const daysUntilMonday = (8 - today.weekday) % 7 || 7;
  return planWeek(addLocalDays(today, daysUntilMonday), timeZone);
}

export interface BestHour {
  /** 0 = Sunday. */
  weekday: number;
  hour: number;
}

/** Best hour on that weekday, else the channel's best hour overall, else 11:00. */
export function postingMinute(weekday: number, bestHours: readonly BestHour[]): number {
  const best = bestHours.find((slot) => slot.weekday === weekday) ?? bestHours[0];
  return best ? best.hour * 60 : DEFAULT_POST_MINUTE;
}

/** Publish date of one plan post. `taken` holds the channel's slots so far and is updated. */
export function planSlot(input: {
  week: PlanWeek;
  /** 0 = Monday … 6 = Sunday. */
  dayOffset: number;
  timeZone: string;
  bestHours: readonly BestHour[];
  taken: Set<number>;
}): Date {
  const day = addLocalDays(input.week.monday, input.dayOffset);
  let minute = postingMinute((input.dayOffset + 1) % 7, input.bestHours);
  let slot = fromLocal(day, minute, input.timeZone);
  while (input.taken.has(slot.getTime())) {
    minute += SAME_SLOT_GAP_MINUTES;
    slot = fromLocal(day, minute, input.timeZone);
  }
  input.taken.add(slot.getTime());
  return slot;
}
