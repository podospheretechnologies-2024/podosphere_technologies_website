import type { InboxAutoSettings } from '../../types/inbox';
import { isOpenHours } from '../inbox/inbox-auto.match';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** "Mon to Sat", "Mon to Wed, Fri" or "Every day". */
function daysText(days: number[]): string {
  const open = WEEK.filter((day) => days.includes(day));
  // No day picked means every day, as in `isWithinBusinessHours`.
  if (open.length === 0 || open.length === WEEK.length) return 'Every day';
  const runs: number[][] = [];
  for (const day of open) {
    const run = runs.at(-1);
    if (run && WEEK.indexOf(day) === WEEK.indexOf(run.at(-1)!) + 1) run.push(day);
    else runs.push([day]);
  }
  return runs
    .map((run) => {
      const names = run.map((day) => DAY_NAMES[day]);
      return names.length > 2 ? `${names[0]} to ${names.at(-1)}` : names.join(', ');
    })
    .join(', ');
}

/** What the visitor is told about the team's hours. */
export function openingHours(
  settings: InboxAutoSettings,
  now: Date
): { open: boolean; hoursText: string } {
  const { hoursStart, hoursEnd, hoursTimezone, hoursDays } = settings;
  const times = hoursStart === hoursEnd ? 'all day' : `${hoursStart} to ${hoursEnd}`;
  const zone = hoursTimezone === 'Asia/Kolkata' ? 'India time' : hoursTimezone;
  return {
    open: isOpenHours(settings, now),
    hoursText: `${daysText(hoursDays)}, ${times} (${zone})`,
  };
}
