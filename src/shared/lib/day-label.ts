import { DEFAULT_ORG_TIMEZONE, todayIn } from './metric-window';

/** "26 Dec 2026" for a YYYY-MM-DD day, the same in every time zone. */
export function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The calendar day of an instant in India (or `tz`), as "26 Dec 2026". */
export function instantDayLabel(instant: string | Date, tz = DEFAULT_ORG_TIMEZONE): string {
  return dayLabel(todayIn(tz, new Date(instant)));
}

export function dayRangeLabel(from: string, to: string): string {
  return `${dayLabel(from)} to ${dayLabel(to)}`;
}
