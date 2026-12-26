import { describe, expect, it } from 'vitest';
import {
  addDays,
  channelNames,
  dayIn,
  formatDayTime,
  formatWeek,
  groupByDay,
  isMonth,
  monthWeeks,
  shiftMonth,
  weekDays,
} from './portal-calendar';

const IST = 'Asia/Kolkata';

describe('portal calendar days', () => {
  it('cuts days at midnight in India, not in UTC', () => {
    expect(dayIn(IST, '2026-12-31T18:29:59Z')).toBe('2026-12-31');
    expect(dayIn(IST, '2026-12-31T18:30:00Z')).toBe('2027-01-01');
    expect(dayIn(IST, '2026-12-31T23:59:00Z')).toBe('2027-01-01');
    expect(formatDayTime(IST, '2026-12-31T18:30:00Z')).toBe('Fri 1 Jan, 12:00 am');
    expect(formatDayTime(IST, '2027-01-03T06:30:00Z')).toBe('Sun 3 Jan, 12:00 pm');
    const days = groupByDay(IST, [
      { date: '2026-12-31T20:00:00Z' },
      { date: '2027-01-01T18:00:00Z' },
    ]);
    expect([...days.keys()]).toEqual(['2027-01-01']);
  });

  it('builds full weeks from Monday, over a new year too', () => {
    expect(weekDays('2027-01-03')).toEqual(weekDays('2026-12-28'));
    expect(formatWeek(weekDays('2027-01-01'))).toBe('28 Dec to 3 Jan 2027');
    const january = monthWeeks('2027-01');
    expect([january[0]![0], january.at(-1)!.at(-1)]).toEqual(['2026-12-28', '2027-01-31']);
    // February 2027 starts on a Monday and has exactly four weeks.
    expect(monthWeeks('2027-02')).toHaveLength(4);
  });

  it('moves over month and year ends', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12-01');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(['2026-12', '2026-13', '2026-1', null].map(isMonth)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('names the account when one platform is there twice', () => {
    expect(
      channelNames([
        { provider: 'instagram', name: 'Shop' },
        { provider: 'instagram', name: 'Outlet' },
        { provider: 'facebook', name: 'Shop' },
      ])
    ).toBe('Instagram (Shop), Instagram (Outlet), Facebook');
  });
});
