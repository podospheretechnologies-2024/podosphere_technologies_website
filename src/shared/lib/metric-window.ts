/**
 * Shared metric windows in an organization IANA timezone, so every page counts the same days:
 * "Last N days" is the last N calendar days INCLUDING today, "This month" is the 1st to today.
 * Only the Meta Ads page differs: Meta's own presets are complete days and leave today out.
 */

export const DEFAULT_ORG_TIMEZONE = 'Asia/Kolkata';

export type MetricWindow = {
  /** Inclusive first day as UTC midnight. Use with DATE columns. */
  from: Date;
  /** Inclusive last day as UTC midnight. Use with DATE columns. */
  to: Date;
  /** Inclusive DateTime start: 00:00 of the first day in tz. */
  fromAt: Date;
  /** Exclusive DateTime end: 00:00 in tz of the day after the last one. */
  until: Date;
  /** The same first and last day as YYYY-MM-DD, to print next to the numbers. */
  fromDay: string;
  toDay: string;
};

export function resolveTimeZone(value: string | null | undefined): string {
  const tz = value?.trim();
  if (!tz) return DEFAULT_ORG_TIMEZONE;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return DEFAULT_ORG_TIMEZONE;
  }
}

function ymdInZone(now: Date, timeZone: string): { y: number; m: number; d: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = Number(parts.find((p) => p.type === 'year')?.value);
    const m = Number(parts.find((p) => p.type === 'month')?.value);
    const d = Number(parts.find((p) => p.type === 'day')?.value);
    if (!y || !m || !d) throw new Error('incomplete date parts');
    return { y, m, d };
  } catch {
    return { y: now.getUTCFullYear(), m: now.getUTCMonth() + 1, d: now.getUTCDate() };
  }
}

function utcMidnight(y: number, m: number, d: number): Date {
  return new Date(Date.UTC(y, m - 1, d));
}

/** 00:00:00 of calendar y-m-d in `timeZone`, as a UTC Date. */
export function zonedMidnight(y: number, m: number, d: number, timeZone: string): Date {
  const utcGuess = Date.UTC(y, m - 1, d);
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(utcGuess)).map((p) => [p.type, p.value])
    );
    const asUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second)
    );
    if (!Number.isFinite(asUtc)) return new Date(utcGuess);
    return new Date(utcGuess - (asUtc - utcGuess));
  } catch {
    return new Date(utcGuess);
  }
}

/** The calendar days `from` to `to` (YYYY-MM-DD, both included) in `timeZone`, as instants. */
export function zonedDayRange(from: string, to: string, timeZone: string): { gte: Date; lt: Date } {
  const midnight = (date: string, plus = 0) => {
    const [y, m, d] = date.split('-').map(Number);
    return zonedMidnight(y, m, d + plus, timeZone);
  };
  return { gte: midnight(from), lt: midnight(to, 1) };
}

/** Today's calendar day in `tz`, as YYYY-MM-DD. */
export function todayIn(tz: string, now = new Date()): string {
  const { y, m, d } = ymdInZone(now, resolveTimeZone(tz));
  return utcMidnight(y, m, d).toISOString().slice(0, 10);
}

/** The window from day `fromDay` to day `toDay` (YYYY-MM-DD, both included) in `tz`. */
export function dayWindow(fromDay: string, toDay: string, tz: string): MetricWindow {
  const { gte, lt } = zonedDayRange(fromDay, toDay, resolveTimeZone(tz));
  return {
    from: new Date(`${fromDay}T00:00:00.000Z`),
    to: new Date(`${toDay}T00:00:00.000Z`),
    fromAt: gte,
    until: lt,
    fromDay,
    toDay,
  };
}

/** The last `days` days in `tz`, today included. */
export function lastDays(days: number, tz: string, now = new Date()): MetricWindow {
  const today = todayIn(tz, now);
  const [y, m, d] = today.split('-').map(Number);
  return dayWindow(utcMidnight(y, m, d - (days - 1)).toISOString().slice(0, 10), today, tz);
}

/** The 1st of the current month in `tz` up to today. */
export function monthToDate(tz: string, now = new Date()): MetricWindow {
  const today = todayIn(tz, now);
  return dayWindow(`${today.slice(0, 8)}01`, today, tz);
}
