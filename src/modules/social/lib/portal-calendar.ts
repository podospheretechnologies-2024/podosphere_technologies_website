import { addLocalDays, localDayKey, toLocal, type LocalDate } from '@/shared/lib/zoned-time';

/*
 * Days (YYYY-MM-DD) and months (YYYY-MM) of the client's calendar, always in the workspace's time
 * zone. Names are written out here so the server and every browser print the same text.
 */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const WEEK_HEADER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const MONTH_PATTERN = /^20\d{2}-(0[1-9]|1[0-2])$/;

export function isMonth(value: unknown): value is string {
  return typeof value === 'string' && MONTH_PATTERN.test(value);
}

function parseDay(day: string): LocalDate {
  const [year, month, date] = day.split('-').map(Number);
  return { year: year!, month: month!, day: date! };
}

function weekdayOf(day: string): number {
  const { year, month, day: date } = parseDay(day);
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay();
}

export function addDays(day: string, days: number): string {
  return localDayKey(addLocalDays(parseDay(day), days));
}

export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/** First day of the month `delta` months away. */
export function shiftMonth(month: string, delta: number): string {
  const { year, month: number } = parseDay(`${month}-01`);
  const index = year * 12 + (number - 1) + delta;
  return localDayKey({ year: Math.floor(index / 12), month: (index % 12) + 1, day: 1 });
}

/** Monday to Sunday around `day`. */
export function weekDays(day: string): string[] {
  const monday = addDays(day, -((weekdayOf(day) + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** The full weeks that hold the month. */
export function monthWeeks(month: string): string[][] {
  const weeks: string[][] = [];
  const next = shiftMonth(month, 1);
  for (let week = weekDays(`${month}-01`); week[0]! < next; week = weekDays(addDays(week[0]!, 7))) {
    weeks.push(week);
  }
  return weeks;
}

/** Calendar day of an instant in `timeZone`. */
export function dayIn(timeZone: string, date: string | Date): string {
  return localDayKey(toLocal(new Date(date), timeZone));
}

/** "10:30 am" */
export function formatTime(timeZone: string, date: string | Date): string {
  const { hour, minute } = toLocal(new Date(date), timeZone);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
}

/** "Sat 3 Jan" */
export function formatDay(day: string): string {
  const { month, day: date } = parseDay(day);
  return `${WEEKDAYS[weekdayOf(day)]} ${date} ${MONTHS[month - 1]!.slice(0, 3)}`;
}

/** "Sat 3 Jan, 10:30 am" */
export function formatDayTime(timeZone: string, date: string | Date): string {
  return `${formatDay(dayIn(timeZone, date))}, ${formatTime(timeZone, date)}`;
}

/** "January 2027" */
export function formatMonth(month: string): string {
  const { year, month: number } = parseDay(`${month}-01`);
  return `${MONTHS[number - 1]} ${year}`;
}

/** "29 Dec to 4 Jan 2027" */
export function formatWeek(days: string[]): string {
  const first = parseDay(days[0]!);
  const last = parseDay(days.at(-1)!);
  const short = (date: LocalDate) => `${date.day} ${MONTHS[date.month - 1]!.slice(0, 3)}`;
  return `${short(first)} to ${short(last)} ${last.year}`;
}

export function timeZoneLabel(timeZone: string): string {
  return timeZone === 'Asia/Kolkata' ? 'India time (IST)' : timeZone.replaceAll('_', ' ');
}

export function groupByDay<T extends { date: string }>(
  timeZone: string,
  items: readonly T[]
): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const item of items) {
    const day = dayIn(timeZone, item.date);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return days;
}

const PROVIDER_LABELS: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  'linkedin-page': 'LinkedIn Page',
  youtube: 'YouTube',
  pinterest: 'Pinterest',
  threads: 'Threads',
  whatsapp: 'WhatsApp',
  'google-business': 'Google Business Profile',
};

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1);
}

/** "Instagram, Facebook"; with the account name where one platform is there twice. */
export function channelNames(channels: readonly { provider: string; name: string }[]): string {
  return channels
    .map(({ provider, name }) => {
      const label = providerLabel(provider);
      const twice = channels.filter((channel) => channel.provider === provider).length > 1;
      return twice ? `${label} (${name})` : label;
    })
    .join(', ');
}
