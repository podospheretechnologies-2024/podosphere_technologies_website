/** Calendar day in some time zone; `month` is 1 to 12. */
export interface LocalDate {
  year: number;
  month: number;
  day: number;
}

export interface LocalDateTime extends LocalDate {
  hour: number;
  minute: number;
  /** 0 = Sunday. */
  weekday: number;
}

const MINUTE_MS = 60 * 1000;

/** Wall-clock date and time of an instant in an IANA time zone. */
export function toLocal(date: Date, timeZone: string): LocalDateTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const year = read('year');
  const month = read('month');
  const day = read('day');
  return {
    year,
    month,
    day,
    hour: read('hour'),
    minute: read('minute'),
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

export function addLocalDays(date: LocalDate, days: number): LocalDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/** 'YYYY-MM-DD', for comparing calendar days. */
export function localDayKey({ year, month, day }: LocalDate): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The instant at which clocks in `timeZone` show this day and minute (0 = midnight). */
export function fromLocal(date: LocalDate, minuteOfDay: number, timeZone: string): Date {
  const wallClock = Date.UTC(date.year, date.month - 1, date.day, 0, minuteOfDay);
  const offsetAt = (time: number) => {
    const local = toLocal(new Date(time), timeZone);
    return (
      Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) -
      Math.floor(time / MINUTE_MS) * MINUTE_MS
    );
  };
  // The offset is looked up twice because it can differ on either side of a clock change.
  const firstGuess = wallClock - offsetAt(wallClock);
  return new Date(wallClock - offsetAt(firstGuess));
}
