/** Which days a plan may use. Pure; a day is 'YYYY-MM-DD' in the workspace's time zone. */
import { PLAN_MAX_POSTS } from '../../config/research';

const DAY_MS = 24 * 60 * 60 * 1000;

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday. */
export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

export interface PlanWindow {
  /** First and last day, both included. A window is 7 days from the start day, not a calendar week. */
  from: string;
  to: string;
  /** Days without a post of this client. */
  free: string[];
  /** Posts to write for this window. */
  posts: number;
}

export function planWindows({
  from,
  weeks,
  perWeek,
  taken,
  earliest,
}: {
  from: string;
  weeks: number;
  perWeek: number;
  taken: ReadonlySet<string>;
  /** Tomorrow: the usual posting time of today may be over. */
  earliest: string;
}): PlanWindow[] {
  const windows = Array.from({ length: weeks }, (_, week): PlanWindow => {
    const days = Array.from({ length: 7 }, (__, day) => addDays(from, week * 7 + day));
    const free = days.filter((day) => day >= earliest && !taken.has(day));
    return { from: days[0], to: days[6], free, posts: Math.min(perWeek, free.length) };
  });
  // Too many for one answer: every week gives up a little, the fullest first, the last one before.
  let total = windows.reduce((sum, window) => sum + window.posts, 0);
  for (; total > PLAN_MAX_POSTS; total -= 1) {
    const most = Math.max(...windows.map((window) => window.posts));
    windows.findLast((window) => window.posts === most)!.posts -= 1;
  }
  return windows;
}
