import {
  addLocalDays,
  fromLocal,
  localDayKey,
  toLocal,
  type LocalDate,
} from '@/shared/lib/zoned-time';
import { planWeek, type PlanWeek } from './weekly-plan.schedule';

const DAYS_IN_WEEK = 7;
/** As in the weekly plan: 3 to 5 posts in a full week, fewer at the edges of the month. */
const WEEK_POSTS_MIN = 3;
const WEEK_POSTS_MAX = 5;
/** From this many days with posts on, someone else has planned the week. */
const BUSY_WEEK_DAYS = 3;

/** First and last dayOffset (0 = Monday) that may get a post. */
export interface DayRange {
  from: number;
  to: number;
}

/** The part of a Monday-to-Sunday week that is in the month and still to come. */
export interface CampaignWeek {
  /** YYYY-MM-DD */
  monday: string;
  week: PlanWeek;
  days: DayRange;
}

export function parseDay(day: string): LocalDate {
  const [year, month, date] = day.split('-').map(Number);
  return { year, month, day: date };
}

function monthKey(day: LocalDate): string {
  return localDayKey(day).slice(0, 7);
}

function daysBetween(from: LocalDate, to: LocalDate): number {
  const utc = ({ year, month, day }: LocalDate) => Date.UTC(year, month - 1, day);
  return Math.round((utc(to) - utc(from)) / (24 * 60 * 60 * 1000));
}

function mondayOf(day: LocalDate): LocalDate {
  const weekday = new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
  return addLocalDays(day, -((weekday + 6) % DAYS_IN_WEEK));
}

/** The month of `now` in the workspace time zone, and those after it. */
export function nextMonths(now: Date, timeZone: string, count: number): string[] {
  const { year, month } = toLocal(now, timeZone);
  return Array.from({ length: count }, (_, index) => {
    const first = new Date(Date.UTC(year, month - 1 + index, 1));
    return first.toISOString().slice(0, 7);
  });
}

function lastDay(month: string): LocalDate {
  const first = parseDay(`${month}-01`);
  return addLocalDays(
    { year: first.year + (first.month === 12 ? 1 : 0), month: (first.month % 12) + 1, day: 1 },
    -1
  );
}

/** Start of the month, and of the one after it, as instants. */
export function monthRange(month: string, timeZone: string): { start: Date; end: Date } {
  return {
    start: fromLocal(parseDay(`${month}-01`), 0, timeZone),
    end: fromLocal(addLocalDays(lastDay(month), 1), 0, timeZone),
  };
}

/**
 * The weeks of the month that still have days to fill, from tomorrow on: the usual posting time of
 * today may be over.
 */
export function remainingWeeks(month: string, now: Date, timeZone: string): CampaignWeek[] {
  const tomorrow = addLocalDays(toLocal(now, timeZone), 1);
  const first = parseDay(`${month}-01`);
  const last = lastDay(month);
  const start = daysBetween(first, tomorrow) > 0 ? tomorrow : first;

  const weeks: CampaignWeek[] = [];
  for (
    let monday = mondayOf(start);
    daysBetween(monday, last) >= 0;
    monday = addLocalDays(monday, DAYS_IN_WEEK)
  ) {
    const days = {
      from: Math.max(0, daysBetween(monday, start)),
      to: Math.min(DAYS_IN_WEEK - 1, daysBetween(monday, last)),
    };
    if (days.from <= days.to) {
      weeks.push({ monday: localDayKey(monday), week: planWeek(monday, timeZone), days });
    }
  }
  return weeks;
}

/** A week belongs to the month that holds most of its days: that of its Thursday. */
export function monthOfWeek(week: PlanWeek): string {
  return monthKey(addLocalDays(week.monday, 3));
}

/** All seven days are in the month of the week. */
export function isWholeWeek(week: PlanWeek): boolean {
  return monthKey(week.monday) === monthKey(addLocalDays(week.monday, DAYS_IN_WEEK - 1));
}

export function inRange(days: DayRange, dayOffset: number): boolean {
  return dayOffset >= days.from && dayOffset <= days.to;
}

/** How many posts to add, given the days of the range that have one; 0 and 0 when it is busy. */
export function weekTarget(days: DayRange, takenDays: number): { min: number; max: number } {
  const open = days.to - days.from + 1;
  const free = open - takenDays;
  const share = (posts: number) => Math.ceil((open * posts) / DAYS_IN_WEEK);
  const max = Math.min(share(WEEK_POSTS_MAX) - takenDays, free);
  if (takenDays >= BUSY_WEEK_DAYS || max <= 0) return { min: 0, max: 0 };
  return { min: Math.min(share(WEEK_POSTS_MIN), max), max };
}
